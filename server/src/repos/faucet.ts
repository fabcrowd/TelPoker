import type { Db } from "../db/types";

export interface FaucetClaimRow {
  amountWei: bigint;
  /** Null until the node has accepted the transfer. */
  txHash: `0x${string}` | null;
  createdAt: Date;
  /** Null until a successful receipt was seen. */
  confirmedAt: Date | null;
}

interface Raw {
  amount_wei: string;
  tx_hash: `0x${string}` | null;
  created_at: Date | string;
  confirmed_at: Date | string | null;
}

export function faucetRepo(db: Db) {
  return {
    async find(address: string): Promise<FaucetClaimRow | null> {
      const rows = await db.query<Raw>(
        "select amount_wei::text as amount_wei, tx_hash, created_at, confirmed_at from faucet_claims where address = $1",
        [address.toLowerCase()],
      );
      const row = rows[0];
      if (!row) return null;
      const confirmedAt = row.confirmed_at === null ? null : new Date(row.confirmed_at);
      return { amountWei: BigInt(row.amount_wei), txHash: row.tx_hash, createdAt: new Date(row.created_at), confirmedAt };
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

    async markSent(address: string, txHash: string): Promise<void> {
      await db.query("update faucet_claims set tx_hash = $2 where address = $1", [address.toLowerCase(), txHash]);
    },

    async confirm(address: string, at: Date): Promise<void> {
      await db.query("update faucet_claims set confirmed_at = $2::timestamptz where address = $1", [address.toLowerCase(), at.toISOString()]);
    },

    async release(address: string): Promise<void> {
      await db.query("delete from faucet_claims where address = $1 and confirmed_at is null", [address.toLowerCase()]);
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
