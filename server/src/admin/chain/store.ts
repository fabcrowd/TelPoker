// The chain reader's own tables and everything that writes them. The page's reads are in reads.ts.
import type { Db } from "../../db/types";
import { kindOfTx, type DecodedLog } from "./decode";

/** The dashboard owns these tables and makes them itself, like admin_actions. */
const SCHEMA = `create table if not exists admin_chain_cursor (
  vault text primary key,
  ledger text not null,
  registry text not null,
  first_block bigint not null,
  next_block bigint not null,
  head_block bigint not null,
  read_at timestamptz not null
);
create table if not exists admin_chain_logs (
  vault text not null,
  block_number bigint not null,
  log_index int not null,
  tx_hash text not null,
  contract text not null,
  event text not null,
  table_id bigint,
  hand_id numeric(20,0),
  player text,
  seat smallint,
  amount numeric(78,0),
  primary key (vault, block_number, log_index)
);
create index if not exists admin_chain_logs_tx on admin_chain_logs (vault, tx_hash);
create index if not exists admin_chain_logs_event on admin_chain_logs (vault, event, hand_id);
create table if not exists admin_chain_hand_players (
  vault text not null,
  hand_id numeric(20,0) not null,
  player text not null,
  primary key (vault, hand_id, player)
);
create table if not exists admin_chain_txs (
  vault text not null,
  tx_hash text not null,
  block_number bigint not null,
  kind text not null,
  block_time timestamptz,
  sender text,
  gas_used numeric(78,0),
  gas_price numeric(78,0),
  fee_wei numeric(78,0),
  primary key (vault, tx_hash)
);
create index if not exists admin_chain_txs_time on admin_chain_txs (vault, block_time);
create index if not exists admin_chain_txs_unfilled on admin_chain_txs (vault, block_number) where block_time is null or sender is null`;

export interface Cursor {
  /** Lower case, like the other two. */
  vault: string;
  ledger: string;
  registry: string;
  firstBlock: bigint;
  nextBlock: bigint;
  headBlock: bigint;
  readAt: Date;
}

export interface StoredLog extends DecodedLog {
  blockNumber: bigint;
  logIndex: number;
  txHash: string;
  /** When the node's log carried it. */
  blockTime?: Date | null;
}

export interface PendingTx {
  txHash: string;
  blockNumber: bigint;
  /** Has its block's time. */
  timed: boolean;
  /** Has its receipt. */
  sent: boolean;
}

export interface Receipt {
  gasUsed: bigint;
  gasPrice: bigint;
  from: string;
}

const made = new WeakMap<Db, Promise<void>>();

/** On first use, and again after a failure. */
export function ensureSchema(db: Db): Promise<void> {
  let ready = made.get(db);
  if (ready === undefined) {
    ready = db.exec(SCHEMA).catch((error: unknown) => {
      made.delete(db);
      throw error;
    });
    made.set(db, ready);
  }
  return ready;
}

/** Rows go to SQL as one parameter, so that a range is a few statements however many logs it has. */
const json = (rows: readonly object[]): string => JSON.stringify(rows, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

/** One range of blocks in one transaction: its logs, the players dealt in, its transactions and the cursor. A range written again adds nothing. */
export async function writeRange(db: Db, cursor: Cursor, logs: readonly StoredLog[]): Promise<void> {
  await ensureSchema(db);
  const rows = logs.map((l) => ({
    block_number: l.blockNumber, log_index: l.logIndex, tx_hash: l.txHash, contract: l.contract, event: l.event, table_id: l.tableId, hand_id: l.handId,
    player: l.player, seat: l.seat, amount: l.amount,
  }));
  const dealt = logs.flatMap((l) => (l.owners ?? []).map((player) => ({ hand_id: l.handId, player })));
  const byTx = new Map<string, StoredLog[]>();
  for (const l of logs) byTx.set(l.txHash, [...(byTx.get(l.txHash) ?? []), l]);
  const txs = [...byTx].map(([hash, own]) => ({
    tx_hash: hash,
    block_number: own[0]?.blockNumber,
    kind: kindOfTx(own),
    block_time: own[0]?.blockTime?.toISOString() ?? null,
  }));

  await db.transaction(async (tx) => {
    await tx.query(
      `insert into admin_chain_logs (vault, block_number, log_index, tx_hash, contract, event, table_id, hand_id, player, seat, amount)
       select $1, r.* from jsonb_to_recordset($2::jsonb) as r(block_number bigint, log_index int, tx_hash text, contract text, event text,
         table_id bigint, hand_id numeric, player text, seat smallint, amount numeric)
       on conflict do nothing`,
      [cursor.vault, json(rows)],
    );
    await tx.query(
      `insert into admin_chain_hand_players (vault, hand_id, player)
       select $1, r.* from jsonb_to_recordset($2::jsonb) as r(hand_id numeric, player text) on conflict do nothing`,
      [cursor.vault, json(dealt)],
    );
    await tx.query(
      `insert into admin_chain_txs (vault, tx_hash, block_number, kind, block_time)
       select $1, r.* from jsonb_to_recordset($2::jsonb) as r(tx_hash text, block_number bigint, kind text, block_time timestamptz)
       on conflict do nothing`,
      [cursor.vault, json(txs)],
    );
    await tx.query(
      `insert into admin_chain_cursor (vault, ledger, registry, first_block, next_block, head_block, read_at)
       values ($1, $2, $3, $4::bigint, $5::bigint, $6::bigint, $7::timestamptz)
       on conflict (vault) do update set next_block = greatest(admin_chain_cursor.next_block, excluded.next_block),
         head_block = excluded.head_block, read_at = excluded.read_at`,
      [cursor.vault, cursor.ledger, cursor.registry, String(cursor.firstBlock), String(cursor.nextBlock), String(cursor.headBlock), cursor.readAt.toISOString()],
    );
  });
}

export async function readCursor(db: Db, vault: string): Promise<Cursor | null> {
  const [row] = await db.query<{ ledger: string; registry: string; first: string; next: string; head: string; read_at: Date }>(
    `select ledger, registry, first_block::text as first, next_block::text as next, head_block::text as head, read_at
     from admin_chain_cursor where vault = $1`,
    [vault],
  );
  if (row === undefined) return null;
  return { vault, ledger: row.ledger, registry: row.registry, firstBlock: BigInt(row.first), nextBlock: BigInt(row.next), headBlock: BigInt(row.head), readAt: row.read_at };
}

/** Oldest first. */
export async function pendingTxs(db: Db, vault: string, limit: number): Promise<PendingTx[]> {
  const rows = await db.query<{ tx_hash: string; block: string; timed: boolean; sent: boolean }>(
    `select tx_hash, block_number::text as block, block_time is not null as timed, sender is not null as sent
     from admin_chain_txs where vault = $1 and (block_time is null or sender is null)
     order by block_number, tx_hash limit $2::int`,
    [vault, limit],
  );
  return rows.map((r) => ({ txHash: r.tx_hash, blockNumber: BigInt(r.block), timed: r.timed, sent: r.sent }));
}

/** Every transaction of the block at once, so that no block is read twice. */
export async function setBlockTime(db: Db, vault: string, blockNumber: bigint, time: Date): Promise<void> {
  await db.query("update admin_chain_txs set block_time = $3::timestamptz where vault = $1 and block_number = $2::bigint and block_time is null", [
    vault,
    String(blockNumber),
    time.toISOString(),
  ]);
}

export async function setReceipt(db: Db, vault: string, txHash: string, { gasUsed, gasPrice, from }: Receipt): Promise<void> {
  await db.query("update admin_chain_txs set sender = $3, gas_used = $4::numeric, gas_price = $5::numeric, fee_wei = $6::numeric where vault = $1 and tx_hash = $2", [
    vault,
    txHash,
    from.toLowerCase(),
    String(gasUsed),
    String(gasPrice),
    String(gasUsed * gasPrice),
  ]);
}
