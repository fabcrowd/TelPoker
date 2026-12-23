import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Hex } from "viem";
import { RATE_LIMIT_PER_SECOND } from "../rate.js";
import { RESULTS_ROOT, serializeResults, type Entry, type ResultsFile, type TxRecord } from "../results.js";
import type { Mode } from "../mode.js";
import type { AuditReport } from "./auditTypes.js";
import type { LoggedTx } from "./chain.js";
import type { FundingPlan, SweepLine } from "./fund.js";

export const TABLE_SUITE = "table-chain";

export interface ResultsArgs {
  mode: Mode;
  chainId: number;
  rpcUrl: string;
  clientVersion: string;
  startedAt: string;
  testAddress: string;
  plan: FundingPlan;
  report: AuditReport | undefined;
  txs: readonly LoggedTx[];
  sweeps: readonly SweepLine[];
  rngSeed: number;
  failure: string | undefined;
}

function entry(id: string, label: string, value: string | number | bigint, unit: string, sampleSize: number, method: string, conditions: string, txs?: TxRecord[]): Entry {
  return { id, label, value: String(value), unit, sampleSize, method, conditions, date: new Date().toISOString(), ...(txs !== undefined ? { txs } : {}) };
}

/** Pure: the results file of a table run, built from the audit's own numbers and the log of sent transactions. */
export function buildResults(args: ResultsArgs): ResultsFile {
  const conditions = `${args.mode === "fork" ? "ANVIL FORK of the Adiri RPC (not the real chain), block time 1 s" : `public RPC ${args.rpcUrl}`}; slice contracts HandLedger, PlayerVault, ComplianceRegistry, not audited; random seed ${args.rngSeed}`;
  const records = args.txs.map((t) => t.record);
  const entries: Entry[] = [
    entry("table.preflight", "Test TEL the run needs", args.plan.totalWei, "wei", 1, "planFunding: players, relayer and test wallet gas reserve", conditions),
    entry("table.transactions", "Every transaction of the run", records.length, "transactions", Math.max(records.length, 1), "receipts of every transaction the runner sent, in confirmation order", conditions, records),
  ];
  const sweepTotal = args.sweeps.reduce((a, s) => a + s.sweptWei, 0n);
  entries.push(entry("table.sweepBack", "TEL returned to the test wallet", sweepTotal, "wei", Math.max(args.sweeps.length, 1), "one transfer per generated key whose balance paid its own fee", conditions));
  if (args.report !== undefined) {
    const s = args.report.summary;
    entries.push(
      entry("table.hands", "Hands in the logs", s.hands, "hands", Math.max(s.hands, 1), "count of HandOpened events", `${conditions}; settled ${s.settled}, voided ${s.voided}`),
      entry("table.audit", "Audit problems", args.report.problems.length, "problems", 1, "chain-only audit (replay, deck, payouts, balances, fees, order, coverage)", conditions),
      entry("table.perHand", "Transactions per hand by kind", JSON.stringify(s.perHand), "json", Math.max(s.hands, 1), "transactions that emitted a hand event, grouped by function and hand id", conditions),
    );
    if (s.toleratedReverts.length > 0) {
      entries.push(entry("table.toleratedReverts", "Tolerated reverted relayer transactions", JSON.stringify(s.toleratedReverts), "json", s.toleratedReverts.length, "reverted openHand, timeout, voidHand, buyIn or requestLeave calls of the relayer; they changed no state and are in neither count", conditions));
    }
    const byTimeout = s.lateActs.filter((a) => a.by === "timeout");
    if (byTimeout.length > 0) {
      entries.push(entry("table.lateActs", "Late acts, no effect, overtaken by a timeout", JSON.stringify(byTimeout), "json", byTimeout.length, "successful act calls of the relayer whose turn an earlier timeout had taken; they changed no state and are in neither count", conditions));
    }
    const byPlayer = s.lateActs.filter((a) => a.by === "player");
    if (byPlayer.length > 0) {
      entries.push(entry("table.lateActsPlayer", "Late acts, no effect, overtaken by the player's own transaction", JSON.stringify(byPlayer), "json", byPlayer.length, "successful act calls of the relayer whose turn an earlier transaction not sent by the relayer (actDirect) had taken; they changed no state and are in neither count", conditions));
    }
    if (s.toleratedVoids.length > 0) {
      entries.push(entry("table.toleratedVoids", "Accepted voids", JSON.stringify(s.toleratedVoids), "json", s.toleratedVoids.length, "stall or force-exit voids before HandStarted with an outside owner dealt in, and earlier sessions' voids that the failed results file in judgedIn already reported; owners read from HandOpened, refunds checked like any void", conditions));
    }
    for (const [kind, g] of Object.entries(s.gasByKind)) {
      entries.push(entry(`table.gas.${kind}`, `Gas used by ${kind} (median)`, g.median, "gas", g.count, `gasUsed of each ${kind} receipt; min ${g.min}, max ${g.max}`, conditions));
    }
  }
  return {
    mode: args.mode,
    suite: TABLE_SUITE,
    chainId: args.chainId,
    rpcUrl: args.rpcUrl,
    clientVersion: args.clientVersion,
    startedAt: args.startedAt,
    finishedAt: new Date().toISOString(),
    testAddress: args.testAddress,
    rateLimitPerSecond: RATE_LIMIT_PER_SECOND,
    entries,
    features: {},
    ...(args.failure !== undefined ? { failure: args.failure, confirmedTransactions: records } : {}),
  };
}

/** Refuses to write text that holds any of the run's keys. A failed run goes to its own `.failed.json`. */
export function writeResults(file: ResultsFile, secrets: readonly Hex[], runId: string, root: string = RESULTS_ROOT, stem: string = TABLE_SUITE): string {
  let text = "";
  for (const key of secrets.length > 0 ? secrets : [undefined]) text = serializeResults(file, key);
  const name = file.failure === undefined ? `${stem}.json` : `${stem}.${runId}.failed.json`;
  const path = join(root, file.mode, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
  return path;
}
