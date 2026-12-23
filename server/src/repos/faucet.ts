import type { Db } from "../db/types";

export interface FaucetClaimRow {
  amountWei: bigint;
  /** The faucet account's nonce of the signed transfer; null, as is the hash, while the row is only reserved. */
  nonce: number | null;
  /** Stored before the broadcast, so the node may or may not have the transfer. */
  txHash: `0x${string}` | null;
  /** The signed transaction; null exactly when the hash is. */
  rawTx: `0x${string}` | null;
  /** When the bytes were last given to the node. */
  broadcastAt: Date | null;
  /** First time the nonce was seen used with no receipt for the hash. */
  replacedSeenAt: Date | null;
  /** The transfer reverted: final. */
  failedAt: Date | null;
  createdAt: Date;
  /** Null until a successful receipt was seen. */
  confirmedAt: Date | null;
}

interface Raw {
  amount_wei: string;
  nonce: number | null;
  tx_hash: `0x${string}` | null;
  raw_tx: `0x${string}` | null;
  broadcast_at: Date | string | null;
  replaced_seen_at: Date | string | null;
  failed_at: Date | string | null;
  created_at: Date | string;
  confirmed_at: Date | string | null;
}

export function faucetRepo(db: Db) {
  return {
    async find(address: string): Promise<FaucetClaimRow | null> {
      const rows = await db.query<Raw>(
        "select amount_wei::text as amount_wei, nonce, tx_hash, raw_tx, broadcast_at, replaced_seen_at, failed_at, created_at, confirmed_at from faucet_claims where address = $1",
        [address.toLowerCase()],
      );
      const row = rows[0];
      if (!row) return null;
      const confirmedAt = row.confirmed_at === null ? null : new Date(row.confirmed_at);
      return {
        amountWei: BigInt(row.amount_wei),
        nonce: row.nonce,
        txHash: row.tx_hash,
        rawTx: row.raw_tx,
        broadcastAt: row.broadcast_at === null ? null : new Date(row.broadcast_at),
        replacedSeenAt: row.replaced_seen_at === null ? null : new Date(row.replaced_seen_at),
        failedAt: row.failed_at === null ? null : new Date(row.failed_at),
        createdAt: new Date(row.created_at),
        confirmedAt,
      };
    },

    /** False when the account already has a row: the primary key decides. */
    async reserve(input: { address: string; amountWei: bigint; clientKey: string; createdAt: Date }): Promise<boolean> {
      const rows = await db.query(
        `insert into faucet_claims (address, amount_wei, client_key, created_at) values ($1, $2::numeric, $3, $4::timestamptz)
         on conflict (address) do nothing returning address`,
        [input.address.toLowerCase(), input.amountWei.toString(), input.clientKey, input.createdAt.toISOString()],
      );
      return rows.length === 1;
    },

    /** False when the reservation is gone: the transfer must then not be broadcast. */
    async markSent(address: string, signed: { nonce: number; hash: string; serialized: string }, at: Date): Promise<boolean> {
      const rows = await db.query(
        "update faucet_claims set nonce = $2, tx_hash = $3, raw_tx = $4, broadcast_at = $5::timestamptz where address = $1 and tx_hash is null returning address",
        [address.toLowerCase(), signed.nonce, signed.hash, signed.serialized, at.toISOString()],
      );
      return rows.length === 1;
    },

    /** Takes the next broadcast of a row: false when its last one is later than `notAfter`, so two requests send once. */
    async takeRebroadcast(address: string, txHash: string, at: Date, notAfter: Date): Promise<boolean> {
      const rows = await db.query(
        "update faucet_claims set broadcast_at = $3::timestamptz where address = $1 and tx_hash = $2 and broadcast_at <= $4::timestamptz returning address",
        [address.toLowerCase(), txHash, at.toISOString(), notAfter.toISOString()],
      );
      return rows.length === 1;
    },

    // confirm and release name the transfer they judged: a row that has since moved on to another one is left alone.
    async confirm(address: string, txHash: string, at: Date): Promise<void> {
      await db.query("update faucet_claims set confirmed_at = $3::timestamptz where address = $1 and tx_hash = $2", [
        address.toLowerCase(),
        txHash,
        at.toISOString(),
      ]);
    },

    async noteReplaced(address: string, txHash: string, at: Date): Promise<void> {
      await db.query("update faucet_claims set replaced_seen_at = $3::timestamptz where address = $1 and tx_hash = $2 and replaced_seen_at is null", [
        address.toLowerCase(),
        txHash,
        at.toISOString(),
      ]);
    },

    async clearReplaced(address: string, txHash: string): Promise<void> {
      await db.query("update faucet_claims set replaced_seen_at = null where address = $1 and tx_hash = $2", [address.toLowerCase(), txHash]);
    },

    async markFailed(address: string, txHash: string, at: Date): Promise<void> {
      await db.query("update faucet_claims set failed_at = $3::timestamptz where address = $1 and tx_hash = $2 and confirmed_at is null", [
        address.toLowerCase(),
        txHash,
        at.toISOString(),
      ]);
    },

    async release(address: string, txHash: string | null): Promise<void> {
      await db.query("delete from faucet_claims where address = $1 and confirmed_at is null and failed_at is null and tx_hash is not distinct from $2::text", [
        address.toLowerCase(),
        txHash,
      ]);
    },

    /** Claims in any state since `since`, of one client when `clientKey` is given. */
    async countSince(since: Date, clientKey?: string): Promise<number> {
      const rows = await db.query<{ n: number }>(
        "select count(*)::int as n from faucet_claims where created_at >= $1::timestamptz and ($2::text is null or client_key = $2)",
        [since.toISOString(), clientKey ?? null],
      );
      return rows[0]?.n ?? 0;
    },
  };
}

export type FaucetRepo = ReturnType<typeof faucetRepo>;
