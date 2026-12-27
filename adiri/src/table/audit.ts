import { leaverProblems, coverageProblems } from "./auditCoverage.js";
import { toleratedVoids, voidReasonProblems } from "./auditVoid.js";
import { claimProblems, configuredFeeProblems, feeProblems, feeSummary, removeSeatProblems, settledFees, timeoutProblems } from "./auditFees.js";
import { replayHands } from "./auditHands.js";
import { countProblems, duplicateActProblems, lateActs, receiptProblems, rakeProblems, relayerOrderProblems, seqProblems, snapshotProblems, sponsorNotes, sponsorProblems, walletProblems, walletProblemsOf } from "./auditMoney.js";
import { toleratedReverts } from "./auditReverts.js";
import { stackLinkProblems } from "./auditStacks.js";
import { contractIdentityProblems, earlierVoidNotes, earlierVoidProblems, relayerSessionOrderProblems, sessionSlice, skippedNonceNotes, splitVoids } from "./auditSession.js";
import type { AuditInput, AuditReport, AuditSummary, ChainLog, ChainTx } from "./auditTypes.js";

const byChainOrder = (a: ChainLog, b: ChainLog): number =>
  a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1;

/** Open-table mode plays whatever hands the people at the table play: it only needs one hand that settled. */
function settledOnlyProblems(hands: readonly { outcome: string }[]): string[] {
  return hands.some((h) => h.outcome === "settled") ? [] : ["coverage: no hand settled"];
}

function median(values: readonly bigint[]): bigint {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)] as bigint;
}

function summarize(input: AuditInput, hands: number, settled: number, voided: number, rest: Pick<AuditSummary, "fees" | "toleratedReverts" | "lateActs" | "toleratedVoids">): AuditSummary {
  const byKind: Record<string, number> = {};
  const gas = new Map<string, bigint[]>();
  for (const tx of input.txs) {
    byKind[tx.fn] = (byKind[tx.fn] ?? 0) + 1;
    gas.set(tx.fn, [...(gas.get(tx.fn) ?? []), tx.gasUsed]);
  }
  const fnOf = new Map<string, ChainTx>(input.txs.map((t) => [t.hash, t]));
  const perHand: Record<string, Record<string, number>> = {};
  const seen = new Set<string>();
  for (const log of input.logs) {
    const id = log.args.handId;
    if (typeof id !== "bigint" || seen.has(`${id}:${log.txHash}`)) continue;
    seen.add(`${id}:${log.txHash}`);
    const kind = fnOf.get(log.txHash)?.fn ?? "unknown";
    const row = (perHand[String(id)] ??= {});
    row[kind] = (row[kind] ?? 0) + 1;
  }
  const gasByKind: AuditSummary["gasByKind"] = {};
  for (const [kind, values] of gas) {
    const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    gasByKind[kind] = { count: values.length, min: String(sorted[0]), median: String(median(values)), max: String(sorted[sorted.length - 1]) };
  }
  return { hands, settled, voided, transactions: input.txs.length, byKind, perHand, gasByKind, ...rest };
}

/**
 * Pure: a list of problems found in data fetched from the chain, and a summary. It reads nothing else (no server data,
 * no driver memory). An empty list means every check passed.
 */
export function auditRun(raw: AuditInput): AuditReport {
  const sorted: AuditInput = { ...raw, logs: [...raw.logs].sort(byChainOrder) };
  const accepted = toleratedVoids(sorted);
  // An accepted void gets the reason checks of an expected one too (a force exit must pay the exiting seat).
  const voidReasons = { ...Object.fromEntries(accepted.map((v) => [v.handId, v.reason])), ...sorted.expected.voidReasons };
  const input: AuditInput = { ...sorted, expected: { ...sorted.expected, voidReasons } };
  const problems: string[] = [];
  const hands = replayHands(input, problems);
  const session = input.session;
  const voids = splitVoids(input.logs, session?.startBlock ?? 0n);
  const voidedOk = new Set([...input.expected.voidedHands, ...accepted.map((v) => BigInt(v.handId))]);
  // A voided hand is already a problem inside the replay; an expected one is taken back out.
  const unexpected = problems.filter((p) => !hands.some((h) => h.outcome === "voided" && voidedOk.has(h.handId) && p.startsWith(`hand ${h.handId}: hand voided`)));
  problems.length = 0;
  problems.push(...unexpected);

  const totalRake = hands.filter((h) => h.outcome === "settled").reduce((a, h) => a + h.rake, 0n);
  // What the players together lose: the rake and the fee of every settled hand (a void gives the fee back).
  const loss = totalRake + settledFees(input, hands);
  const leavers = leaverProblems(input.logs, hands, problems);
  const coverage = input.expected.coverage === "settled-only" ? settledOnlyProblems(hands) : coverageProblems(hands, input.logs, leavers);
  const feeRules = [...configuredFeeProblems(input), ...stackLinkProblems(input, hands), ...feeProblems(input, hands), ...claimProblems(input, hands), ...timeoutProblems(input), ...removeSeatProblems(input), ...duplicateActProblems(input)];
  if (session === undefined) {
    problems.push(
      ...voidReasonProblems(input), ...receiptProblems(input), ...relayerOrderProblems(input), ...seqProblems(input.logs), ...snapshotProblems(input),
      ...walletProblems(input, loss), ...sponsorProblems(input), ...rakeProblems(input, totalRake), ...countProblems(input, hands.length), ...feeRules, ...coverage,
    );
  } else {
    // Every check keeps its strength over the whole history, except the ones that compare with the runner's own memory or a session-start reading.
    const mine = sessionSlice(input, session.startBlock);
    const sessionHands = mine.logs.filter((l) => l.name === "HandOpened").length;
    problems.push(
      ...earlierVoidProblems(voids, accepted),...voidReasonProblems(input), ...receiptProblems(input), ...relayerSessionOrderProblems(input, session.startBlock, session.relayerNonceAtStart),
      ...seqProblems(input.logs), ...snapshotProblems(input), ...walletProblemsOf(mine, loss, false), ...sponsorProblems(input), ...contractIdentityProblems(input, loss),
      ...rakeProblems(input, totalRake, session.startBlock), ...countProblems(mine, sessionHands), ...feeRules, ...coverage,
    );
  }
  const settled = hands.filter((h) => h.outcome === "settled").length;
  const voided = hands.filter((h) => h.outcome === "voided").length;
  const reverts = toleratedReverts(input);
  const late = lateActs(input);
  const byTimeout = late.filter((a) => a.by === "timeout").length;
  const byPlayer = late.length - byTimeout;
  const notes = [
    ...sponsorNotes(input),
    ...earlierVoidNotes(voids, accepted), ...(session === undefined ? [] : skippedNonceNotes(input, session.startBlock)),
    ...accepted.filter((v) => voids.later.includes(BigInt(v.handId))).map((v) => `hand ${v.handId} was voided in this session (reason ${v.reason}) in the seed round, accepted: outside owner ${v.outsideOwners.join(", ")} was dealt in; every chip and the fee went back unless a problem says otherwise`),
    ...(reverts.length === 0 ? [] : [`${reverts.length} tolerated reverted relayer transactions: ${reverts.map((r) => `${r.fn} ${r.hash} (${r.reason})`).join(", ")}`]),
    ...(byTimeout === 0 ? [] : [`${byTimeout} late act(s) overtaken by a timeout`]),
    ...(byPlayer === 0 ? [] : [`${byPlayer} late act(s) overtaken by the player's own transaction`]),
    ...late.map((a) => `late act, no effect: hand ${a.handId} seq ${a.seq} ${a.hash}`),
  ];
  const feeLine = feeSummary(input, session === undefined ? input : sessionSlice(input, session.startBlock));
  return { problems, notes, summary: summarize(input, hands.length, settled, voided, { fees: feeLine, toleratedReverts: reverts, lateActs: late, toleratedVoids: accepted }) };
}
