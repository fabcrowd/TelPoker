import { ADIRI } from "../../network.js";
import { coverageProblems, leaverProblems } from "../auditCoverage.js";
import { fetchRunLogs } from "../auditFetch.js";
import { replayHands } from "../auditHands.js";
import type { AuditInput } from "../auditTypes.js";
import type { ChainReader } from "./chainView.js";
import type { Plan } from "./policy.js";

export interface CoverageState {
  /** The audit's own coverage lines that do not hold yet. */
  missing: string[];
  /** Hands in the logs, open one included. */
  hands: number;
  settled: number;
}

const PLAN_FOR: readonly (readonly [string, Plan])[] = [
  ["ended before the flop", "foldPreflop"],
  ["showdown", "showdown"],
  ["two pot layers", "sidepot"],
  ["timeout that folded", "timeoutFold"],
  ["asked to leave", "leave"],
];

/** The plan that would close the first missing coverage line, or random when nothing is missing. */
export function planFor(missing: readonly string[]): Plan {
  for (const [needle, plan] of PLAN_FOR) if (missing.some((m) => m.includes(needle))) return plan;
  return "random";
}

/**
 * Runs the audit's own replay and coverage rule on the chain logs so far. The hand in progress adds a replay
 * problem that is ignored here; only the coverage lines are returned.
 */
export async function coverageNow(r: ChainReader): Promise<CoverageState> {
  const logs = await fetchRunLogs(r.client, r.deployment);
  const d = r.deployment;
  const input: AuditInput = {
    chainId: ADIRI.chainId,
    expectedChainId: ADIRI.chainId,
    table: d.table,
    config: { smallBlind: d.config.smallBlind, bigBlind: d.config.bigBlind, rakeBps: d.config.rakeBps, rakeCap: d.config.rakeCap, maxSeats: d.config.maxSeats,
      maxBuyIn: d.config.maxBuyIn, handFee: d.config.handFee, actTimeout: d.config.actTimeout, seedTimeout: d.config.seedTimeout, settleTimeout: d.config.settleTimeout },
    addresses: { ledger: d.ledger, vault: d.vault, treasury: d.treasury, relayer: d.relayer, operator: d.operator, players: [] },
    logs,
    txs: [],
    snapshots: [],
    balances: { walletBefore: [], walletAfter: [], lobbyAfter: [], stackAfter: [], treasuryBefore: 0n, treasuryAfter: 0n },
    expected: { hands: 0, txCounts: {}, voidedHands: [], handFee: d.config.handFee },
  };
  const ignored: string[] = [];
  const hands = replayHands(input, ignored);
  const leavers = leaverProblems(logs, hands, ignored);
  return { missing: coverageProblems(hands, logs, leavers), hands: hands.length, settled: hands.filter((h) => h.outcome === "settled").length };
}
