// The chain-only audit of several tables that share one ledger, one vault and one relayer. Each table's hands are
// replayed and checked against its own config; the money that the tables share is checked once over all of them.
import { leaverProblems } from "./auditCoverage.js";
import { claimProblems, configuredFeeProblems, feeProblems, removeSeatProblems, settledFees, timeoutProblems } from "./auditFees.js";
import { replayHands, type HandRecord } from "./auditHands.js";
import { countProblems, duplicateActProblems, rakeProblems, receiptProblems, relayerOrderProblems, seqProblems, snapshotProblems, sponsorNotes, sponsorProblems, walletProblems } from "./auditMoney.js";
import { stackLinkProblems } from "./auditStacks.js";
import type { AuditConfig, AuditInput, BalanceSnapshot, ChainLog } from "./auditTypes.js";

export interface TableReading {
  table: number;
  /** The table's config as the chain has it. */
  config: AuditConfig;
  /** The hand fee the run configured, wei. */
  handFee: bigint;
  /** This table's balances at the final block; the contract and lobby balances are the same in every reading. */
  snapshot: BalanceSnapshot;
}

export interface TablesReport {
  problems: string[];
  /** Things a check could not do. */
  notes: string[];
  hands: number;
  settled: number;
  voided: number;
  transactions: number;
  settledByTable: Record<number, number>;
}

const byChainOrder = (a: ChainLog, b: ChainLog): number => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);
const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);

/** The ledger's logs of one table: those that name it, and those that name one of its hands. */
export function logsOfTable(logs: readonly ChainLog[], table: number): ChainLog[] {
  const hands = new Set(logs.filter((l) => l.name === "HandOpened" && Number(l.args.table) === table).map((l) => l.args.handId));
  return logs.filter((l) => (l.args.table !== undefined ? Number(l.args.table) === table : hands.has(l.args.handId)));
}

/** The tables' balances added up, so the two contracts are checked against everything they owe. */
export function combinedSnapshot(tables: readonly TableReading[]): BalanceSnapshot {
  const first = tables[0]?.snapshot;
  if (first === undefined) throw new Error("no table to audit");
  const snapshots = tables.map((t) => t.snapshot);
  return {
    ...first,
    unswept: sum(snapshots.map((s) => s.unswept)),
    unclaimedFees: sum(snapshots.map((s) => s.unclaimedFees)),
    committed: sum(snapshots.map((s) => s.committed)),
    seatStacks: snapshots.flatMap((s) => s.seatStacks),
  };
}

interface TableResult {
  problems: string[];
  hands: HandRecord[];
  rake: bigint;
  loss: bigint;
}

function auditTable(base: AuditInput, t: TableReading): TableResult {
  const input: AuditInput = { ...base, table: t.table, config: t.config, logs: logsOfTable(base.logs, t.table), snapshots: [t.snapshot], expected: { ...base.expected, handFee: t.handFee } };
  const problems: string[] = [];
  const hands = replayHands(input, problems);
  leaverProblems(input.logs, hands, problems);
  problems.push(...configuredFeeProblems(input), ...stackLinkProblems(input, hands), ...feeProblems(input, hands), ...claimProblems(input, hands), ...timeoutProblems(input), ...removeSeatProblems(input));
  const rake = sum(hands.filter((h) => h.outcome === "settled").map((h) => h.rake));
  return { problems: problems.map((p) => `table ${t.table}: ${p}`), hands, rake, loss: rake + settledFees(input, hands) };
}

/** `base` holds the whole run: every log, transaction and balance. Its own table, config and snapshots are not read. */
export function auditTables(base: AuditInput, tables: readonly TableReading[]): TablesReport {
  const input: AuditInput = { ...base, logs: [...base.logs].sort(byChainOrder), snapshots: [combinedSnapshot(tables)] };
  const results = tables.map((t) => auditTable(input, t));
  const hands = results.flatMap((r) => r.hands);
  const covered = tables.reduce((n, t) => n + logsOfTable(input.logs, t.table).filter((l) => l.name === "HandOpened").length, 0);
  const opened = input.logs.filter((l) => l.name === "HandOpened").length;
  const problems = [
    ...results.flatMap((r) => r.problems),
    ...(covered === opened ? [] : [`${opened - covered} hand(s) belong to a table that was not audited`]),
    ...receiptProblems(input), ...relayerOrderProblems(input), ...seqProblems(input.logs), ...duplicateActProblems(input), ...snapshotProblems(input),
    ...walletProblems(input, sum(results.map((r) => r.loss))), ...sponsorProblems(input), ...rakeProblems(input, sum(results.map((r) => r.rake))), ...countProblems(input, hands.length),
  ];
  return {
    problems,
    notes: sponsorNotes(input),
    hands: hands.length,
    settled: hands.filter((h) => h.outcome === "settled").length,
    voided: hands.filter((h) => h.outcome === "voided").length,
    transactions: input.txs.length,
    settledByTable: Object.fromEntries(tables.map((t, i) => [t.table, (results[i] as TableResult).hands.filter((h) => h.outcome === "settled").length])),
  };
}
