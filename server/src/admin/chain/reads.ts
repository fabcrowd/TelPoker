// Every figure of the /admin/chain page, from the reader's tables. Selects only, of the read-only connection. A day is the
// UTC day of the block's time: a transaction without one yet is in the totals and in no day.
import type { Db } from "../../db/types";

export const CHART_DAYS = 30;
export const TABLE_DAYS = 14;
const DAY_MS = 86_400_000;

export interface Deployment {
  vault: string;
  nextBlock: bigint;
  headBlock: bigint;
  readAt: Date;
}

export interface Day {
  day: string;
  txs: number;
  settled: number;
  rake: string;
  fees: string;
  deposits: string;
  withdrawals: string;
  gas: string;
  fee: string;
  players: number;
}

export interface Figures {
  txs: number;
  /** Without a receipt. */
  waiting: number;
  /** Without a block time. */
  untimed: number;
  senders: number;
  gas: string;
  fee: string;
  events: number;
  /** By event name: how many, and the sum of their amounts in wei. */
  byEvent: ReadonlyMap<string, { n: number; wei: string }>;
  kinds: { kind: string; n: number }[];
  /** The sender of the most transactions. */
  relayer: { sender: string; fee: string } | null;
  dealt: number;
  /** Oldest first, today last. */
  days: Day[];
}

/** Read most recently first. The reader makes its tables, so they may not be there. */
export async function deployments(db: Db): Promise<Deployment[]> {
  const [found] = await db.query<{ found: boolean }>("select to_regclass('admin_chain_cursor') is not null as found");
  if (!found?.found) return [];
  const rows = await db.query<{ vault: string; next: string; head: string; read_at: Date }>(
    "select vault, next_block::text as next, head_block::text as head, read_at from admin_chain_cursor order by read_at desc, vault",
  );
  return rows.map((r) => ({ vault: r.vault, nextBlock: BigInt(r.next), headBlock: BigInt(r.head), readAt: r.read_at }));
}

const dayOf = "to_char((t.block_time at time zone 'UTC')::date, 'YYYY-MM-DD')";
const TIMED_LOGS = "admin_chain_logs l join admin_chain_txs t on t.vault = l.vault and t.tx_hash = l.tx_hash";

async function perDay(db: Db, vault: string, now: number): Promise<Day[]> {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));
  const keys = Array.from({ length: CHART_DAYS }, (_, i) => new Date(today - (CHART_DAYS - 1 - i) * DAY_MS).toISOString().slice(0, 10));
  const params = [vault, `${keys[0]}T00:00:00Z`];
  const [txs, events, players] = await Promise.all([
    db.query<{ day: string; n: number; gas: string; fee: string }>(
      `select ${dayOf} as day, count(*)::int as n, coalesce(sum(t.gas_used), 0)::text as gas, coalesce(sum(t.fee_wei), 0)::text as fee
       from admin_chain_txs t where t.vault = $1 and t.block_time >= $2::timestamptz group by 1`,
      params,
    ),
    db.query<{ day: string; event: string; n: number; wei: string }>(
      `select ${dayOf} as day, l.event, count(*)::int as n, coalesce(sum(l.amount), 0)::text as wei
       from ${TIMED_LOGS} where l.vault = $1 and t.block_time >= $2::timestamptz group by 1, 2`,
      params,
    ),
    db.query<{ day: string; n: number }>(
      `select ${dayOf} as day, count(distinct p.player)::int as n
       from ${TIMED_LOGS} join admin_chain_hand_players p on p.vault = l.vault and p.hand_id = l.hand_id
       where l.vault = $1 and l.event = 'HandOpened' and t.block_time >= $2::timestamptz group by 1`,
      params,
    ),
  ]);
  return keys.map((day) => {
    const tx = txs.find((r) => r.day === day);
    const of = (event: string) => events.find((r) => r.day === day && r.event === event);
    return {
      day,
      txs: tx?.n ?? 0,
      settled: of("HandSettled")?.n ?? 0,
      rake: of("HandSettled")?.wei ?? "0",
      fees: of("HandFeeCharged")?.wei ?? "0",
      deposits: of("Deposited")?.wei ?? "0",
      withdrawals: of("Withdrawn")?.wei ?? "0",
      gas: tx?.gas ?? "0",
      fee: tx?.fee ?? "0",
      players: players.find((r) => r.day === day)?.n ?? 0,
    };
  });
}

export async function figures(db: Db, vault: string, now: number): Promise<Figures> {
  const [totals, events, kinds, relayer, dealt, days] = await Promise.all([
    db.query<{ txs: number; waiting: number; untimed: number; senders: number; gas: string; fee: string }>(
      `select count(*)::int as txs, count(*) filter (where sender is null)::int as waiting, count(*) filter (where block_time is null)::int as untimed,
         count(distinct sender)::int as senders, coalesce(sum(gas_used), 0)::text as gas, coalesce(sum(fee_wei), 0)::text as fee
       from admin_chain_txs where vault = $1`,
      [vault],
    ),
    db.query<{ event: string; n: number; wei: string }>(
      "select event, count(*)::int as n, coalesce(sum(amount), 0)::text as wei from admin_chain_logs where vault = $1 group by event",
      [vault],
    ),
    db.query<{ kind: string; n: number }>("select kind, count(*)::int as n from admin_chain_txs where vault = $1 group by kind order by n desc, kind", [vault]),
    db.query<{ sender: string; fee: string }>(
      `select sender, coalesce(sum(fee_wei), 0)::text as fee from admin_chain_txs where vault = $1 and sender is not null
       group by sender order by count(*) desc, sender limit 1`,
      [vault],
    ),
    db.query<{ n: number }>("select count(distinct player)::int as n from admin_chain_hand_players where vault = $1", [vault]),
    perDay(db, vault, now),
  ]);
  const [t] = totals;
  if (t === undefined) throw new Error("the chain totals query gave no row");
  return {
    ...t,
    events: events.reduce((sum, e) => sum + e.n, 0),
    byEvent: new Map(events.map((e) => [e.event, { n: e.n, wei: e.wei }])),
    kinds,
    relayer: relayer[0] ?? null,
    dealt: dealt[0]?.n ?? 0,
    days,
  };
}
