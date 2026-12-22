import type { Address } from "viem";
import type { HandRecord } from "./auditHands.js";
import type { ChainLog } from "./auditTypes.js";

const after = (a: { block: bigint; logIndex: number }, b: { blockNumber: bigint; logIndex: number }): boolean =>
  b.blockNumber > a.block || (b.blockNumber === a.block && b.logIndex > a.logIndex);

/**
 * A seat that asked to leave while a hand was open must be paid, after that hand ended, exactly its stack from the
 * engine's replay. Returns the number of such seats; problems are added for any that were not paid correctly.
 */
export function leaverProblems(logs: readonly ChainLog[], hands: readonly HandRecord[], problems: string[]): number {
  let open: HandRecord | undefined;
  let found = 0;
  for (const log of logs) {
    if (log.name === "HandOpened") open = hands.find((h) => h.handId === (log.args.handId as bigint));
    if (log.name === "HandSettled" || log.name === "HandVoided") open = undefined;
    if (log.name !== "LeaveRequested" || log.args.immediate === true) continue;
    if (open === undefined) {
      problems.push(`a leave was marked pending at block ${log.blockNumber} with no hand open`);
      continue;
    }
    found += 1;
    const seat = log.args.seat as number;
    const owner = log.args.owner as Address;
    const hand = open;
    const paid = logs.find(
      (l) => l.name === "SeatPaid" && l.args.seat === seat && (l.args.owner as Address).toLowerCase() === owner.toLowerCase() && hand.endedAt !== null && after(hand.endedAt, l),
    );
    const pos = hand.seatNumbers.indexOf(seat);
    if (paid === undefined) problems.push(`hand ${hand.handId}: seat ${seat} asked to leave and was not paid after the hand ended`);
    else if (hand.outcome === "settled" && paid.args.amount !== hand.finalStacks[pos]) {
      problems.push(`hand ${hand.handId}: seat ${seat} was paid ${String(paid.args.amount)}, its stack after the hand is ${String(hand.finalStacks[pos])}`);
    }
  }
  return found;
}

/** A settled all-in hand with at least two pot layers whose payout differs from a single-pot split. */
export function isSidePotHand(h: HandRecord): boolean {
  return h.outcome === "settled" && (h.pots?.layers ?? 0) >= 2 && h.pots?.differsFromSinglePot === true;
}

/** The kinds of hand the run must contain. A missing kind is a problem. */
export function coverageProblems(hands: readonly HandRecord[], logs: readonly ChainLog[], leavers: number): string[] {
  const settled = hands.filter((h) => h.outcome === "settled");
  const has = {
    preflopEnd: settled.some((h) => h.boardCount === 0 && h.rake === 0n),
    showdown: settled.some((h) => h.boardCount === 5 && h.folded.filter((f) => !f).length >= 2),
    sidePot: settled.some(isSidePotHand),
    timeoutFold: logs.some((l) => l.name === "Acted" && l.args.timedOut === true && l.args.action === 0),
    leaver: leavers > 0,
  };
  const missing: string[] = [];
  if (!has.preflopEnd) missing.push("a hand that ended before the flop with no rake");
  if (!has.showdown) missing.push("a showdown with five board cards");
  if (!has.sidePot) missing.push("an all-in hand with at least two pot layers whose payout differs from a single-pot split");
  if (!has.timeoutFold) missing.push("a timeout that folded");
  if (!has.leaver) missing.push("a seat that asked to leave during a hand and was paid after that hand settled");
  return missing.map((m) => `coverage: the run lacks ${m}`);
}
