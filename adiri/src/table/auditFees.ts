import type { Address } from "viem";
import { feePaid } from "../funded.js";
import type { HandRecord } from "./auditHands.js";
import type { AuditInput, AuditSummary, ChainLog } from "./auditTypes.js";

// The per-hand fee rules and the timestamp rules of the contracts' timeouts (HandLedger.sol: startHand charges the fee,
// settle credits it to the table's unclaimed fees, every void refunds it, claimHandFees pays it to the relayer).

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const same = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();
const total = (log: ChainLog): bigint => (log.args.feePerSeat as bigint) * BigInt(log.args.seats as number);
const byChainOrder = (a: ChainLog, b: ChainLog): number => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);

const ofHand = (logs: readonly ChainLog[], name: string, handId: bigint): ChainLog[] => logs.filter((l) => l.name === name && l.args.handId === handId);

/** The other fee rules take the fee from the table's on-chain config, so that config must carry the run's configured fee. */
export function configuredFeeProblems(input: AuditInput): string[] {
  const { handFee } = input.config;
  return handFee === input.expected.handFee ? [] : [`the table's handFee on chain is ${handFee} wei, the run is configured with ${input.expected.handFee} wei`];
}

/** Per hand: exactly one HandFeeCharged with the table's fee and the dealt-in count; a void refunds exactly what was charged; stacks add up. */
export function feeProblems(input: AuditInput, hands: readonly HandRecord[]): string[] {
  const problems: string[] = [];
  const fee = input.config.handFee;
  for (const hand of hands) {
    if (hand.outcome === "open") continue;
    const id = hand.handId;
    const n = hand.seatNumbers.length;
    const charged = ofHand(input.logs, "HandFeeCharged", id);
    const refunded = ofHand(input.logs, "HandFeeRefunded", id);
    const started = input.logs.some((l) => l.name === "HandStarted" && l.args.handId === id);
    const wanted = started && fee > 0n ? 1 : 0;
    if (charged.length !== wanted) {
      problems.push(
        wanted === 1 && charged.length === 0
          ? `hand ${id}: no HandFeeCharged event (the table's handFee is ${fee}, ${n} seats were dealt in)`
          : `hand ${id}: HandFeeCharged appears ${charged.length} times, expected ${wanted}`,
      );
    }
    const first = charged[0];
    if (first !== undefined) {
      if (first.args.feePerSeat !== fee) problems.push(`hand ${id}: HandFeeCharged feePerSeat ${String(first.args.feePerSeat)} differs from the table's handFee ${fee}`);
      if (first.args.seats !== n) problems.push(`hand ${id}: HandFeeCharged seats ${String(first.args.seats)}, ${n} seats were dealt in`);
    }
    if (hand.outcome === "settled") {
      if (refunded.length > 0) problems.push(`hand ${id}: HandFeeRefunded on a settled hand`);
      const want = sum(hand.finalStacks) + hand.rake + (first === undefined ? 0n : total(first));
      const have = sum(hand.startStacks);
      if (have !== want) problems.push(`hand ${id}: start stacks ${have} differ from final stacks ${sum(hand.finalStacks)} + rake ${hand.rake} + fee ${first === undefined ? 0n : total(first)}`);
      continue;
    }
    const back = refunded[0];
    if (first === undefined) {
      if (refunded.length > 0) problems.push(`hand ${id}: HandFeeRefunded without a HandFeeCharged`);
    } else if (back === undefined || refunded.length !== 1) {
      problems.push(`hand ${id}: the void did not give the fee back: ${refunded.length} HandFeeRefunded events after HandFeeCharged`);
    } else if (back.args.feePerSeat !== first.args.feePerSeat || back.args.seats !== first.args.seats) {
      problems.push(
        `hand ${id}: HandFeeRefunded (feePerSeat ${String(back.args.feePerSeat)}, seats ${String(back.args.seats)}) differs from HandFeeCharged (feePerSeat ${String(first.args.feePerSeat)}, seats ${String(first.args.seats)})`,
      );
    }
    if (sum(hand.startStacks) !== sum(hand.finalStacks)) problems.push(`hand ${id}: a void must return every wei: start stacks ${sum(hand.startStacks)}, final stacks ${sum(hand.finalStacks)}`);
  }
  return problems;
}

/** Fees of the hands that settled (what the table kept), from the chain's HandFeeCharged events. */
export function settledFees(input: AuditInput, hands: readonly HandRecord[]): bigint {
  return sum(hands.filter((h) => h.outcome === "settled").flatMap((h) => ofHand(input.logs, "HandFeeCharged", h.handId).slice(0, 1).map(total)));
}

/** Claims go only to the table's relayer; claimed plus still unclaimed equals the fees of all settled hands. */
export function claimProblems(input: AuditInput, hands: readonly HandRecord[]): string[] {
  const problems: string[] = [];
  const claims = input.logs.filter((l) => l.name === "HandFeesClaimed");
  for (const claim of claims) {
    if (!same(claim.args.relayer as Address, input.addresses.relayer)) {
      problems.push(`HandFeesClaimed at block ${claim.blockNumber} names ${String(claim.args.relayer)} as the receiver, not the table's relayer ${input.addresses.relayer}`);
    }
    const tx = input.txs.find((t) => t.hash === claim.txHash);
    if (tx !== undefined && !same(tx.from, input.addresses.relayer)) {
      problems.push(`claimHandFees transaction ${tx.hash} was sent by ${tx.from}, not the relayer ${input.addresses.relayer}`);
    }
  }
  const last = input.snapshots[input.snapshots.length - 1];
  if (last === undefined) return problems;
  const claimed = sum(claims.map((l) => l.args.amount as bigint));
  const owed = settledFees(input, hands);
  if (claimed + last.unclaimedFees !== owed) {
    problems.push(`HandFeesClaimed total ${claimed} plus unclaimed fees ${last.unclaimedFees} differ from the fees of the settled hands ${owed}`);
  }
  return problems;
}

/** Fees charged in hands that were open at `block` (still held by the table). */
export function heldFeesAt(logs: readonly ChainLog[], block: bigint): bigint {
  const held = new Map<bigint, bigint>();
  for (const log of [...logs].sort(byChainOrder)) {
    if (log.blockNumber > block) break;
    if (log.name === "HandFeeCharged") held.set(log.args.handId as bigint, total(log));
    else if (log.name === "HandSettled" || log.name === "HandVoided") held.delete(log.args.handId as bigint);
  }
  return sum([...held.values()]);
}

const PROGRESS = new Set(["HandOpened", "HandStarted", "BlindPosted", "StreetDealt", "Acted"]);
const VOID_STALL = 1;
const VOID_FORCE_EXIT = 4;
const FOLD = 0;

/** The player asked for this leave: `requestLeave` (the contract checked its signature), or `requestLeaveDirect` from the owner's own wallet. */
function leftByPlayer(input: AuditInput, log: ChainLog): boolean {
  const tx = input.txs.find((t) => t.hash === log.txHash);
  return tx?.fn === "requestLeave" || (tx?.fn === "requestLeaveDirect" && same(tx.from, log.args.owner as Address));
}

/**
 * `removeSeat` lets the relayer drop a seat on its own. The contract source refuses it for a seat in the open hand, but a
 * deployment from before that change only marks such a seat as leaving and then accepts a timeout at once: the player is folded
 * with no time to act. So on a seat dealt into the open hand and not yet folded it is a problem.
 */
export function removeSeatProblems(input: AuditInput): string[] {
  const problems: string[] = [];
  const removals = new Set(input.txs.filter((t) => t.fn === "removeSeat").map((t) => t.hash));
  let hand: { id: bigint; live: Set<number> } | undefined;
  for (const log of [...input.logs].sort(byChainOrder)) {
    const seat = log.args.seat as number;
    if (log.name === "HandOpened") hand = { id: log.args.handId as bigint, live: new Set(log.args.seats as readonly number[]) };
    else if (log.name === "HandSettled" || log.name === "HandVoided") hand = undefined;
    else if (log.name === "Acted" && log.args.action === FOLD) hand?.live.delete(seat);
    else if (log.name === "LeaveRequested" && removals.has(log.txHash) && hand?.live.has(seat) === true) {
      problems.push(`hand ${hand.id}: removeSeat ${log.txHash} at block ${log.blockNumber} marked seat ${seat} as leaving while it was dealt in and not folded`);
    }
  }
  return problems;
}

/**
 * A timeout, a stall void and a force exit must sit in a block whose timestamp is at least the hand's last progress plus the
 * wait: actTimeout (unless the player to act had asked to leave), seedTimeout before HandStarted, settleTimeout after it.
 * Last progress is the block timestamp of the hand's latest HandOpened, HandStarted, BlindPosted, StreetDealt or Acted.
 */
export function timeoutProblems(input: AuditInput): string[] {
  const problems: string[] = [];
  const { actTimeout, seedTimeout, settleTimeout } = input.config;
  const progress = new Map<bigint, bigint>();
  const started = new Set<bigint>();
  const leaving = new Set<number>();
  const timeOf = (log: ChainLog): bigint => input.txs.find((t) => t.hash === log.txHash)?.timestamp ?? log.timestamp;
  const check = (log: ChainLog, what: string, label: string, wait: number): void => {
    const id = log.args.handId as bigint;
    const last = progress.get(id);
    if (last === undefined) return;
    const deadline = last + BigInt(wait);
    const at = timeOf(log);
    if (at < deadline) problems.push(`hand ${id}: ${what} in block ${log.blockNumber} at timestamp ${at} is before its deadline ${deadline} (last progress ${last} + ${label} ${wait})`);
  };
  for (const log of [...input.logs].sort(byChainOrder)) {
    const id = log.args.handId as bigint | undefined;
    if (log.name === "LeaveRequested") {
      if (leftByPlayer(input, log)) leaving.add(log.args.seat as number);
    } else if (log.name === "SeatPaid" || log.name === "BoughtIn") leaving.delete(log.args.seat as number);
    else if (log.name === "HandStarted") started.add(id as bigint);
    if (log.name === "Acted" && log.args.timedOut === true && !leaving.has(log.args.seat as number)) check(log, "timeout", "actTimeout", actTimeout);
    if (log.name === "HandVoided" && (log.args.reason === VOID_STALL || log.args.reason === VOID_FORCE_EXIT)) {
      const what = log.args.reason === VOID_STALL ? "stall void" : "force exit";
      if (started.has(id as bigint)) check(log, what, "settleTimeout", settleTimeout);
      else check(log, what, "seedTimeout", seedTimeout);
    }
    if (PROGRESS.has(log.name) && id !== undefined) progress.set(id, log.timestamp);
  }
  return problems;
}

/** The summary's fee line. `session` is the input cut at the session's first block (or the whole input). */
export function feeSummary(input: AuditInput, session: AuditInput): AuditSummary["fees"] {
  const of = (name: string): bigint => sum(session.logs.filter((l) => l.name === name).map(total));
  const claimed = sum(session.logs.filter((l) => l.name === "HandFeesClaimed").map((l) => l.args.amount as bigint));
  const gas = sum(session.txs.filter((t) => same(t.from, input.addresses.relayer)).map(feePaid));
  const last = input.snapshots[input.snapshots.length - 1];
  return {
    charged: String(of("HandFeeCharged")),
    refunded: String(of("HandFeeRefunded")),
    claimed: String(claimed),
    unclaimed: String(last?.unclaimedFees ?? 0n),
    relayerGas: String(gas),
  };
}
