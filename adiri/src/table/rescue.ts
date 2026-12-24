import type { Address } from "viem";
import { secondsLeft } from "./chainTime.js";

// The decision logic of the rescue of a dead run: which call to make for which chain state. It reads nothing and sends nothing.
// Phase numbers are HandLedger's: Opened 1, Blinds 2, AwaitDeal 3, Betting 4, AwaitSettle 5.
const OPENED = 1;
const BLINDS = 2;
const AWAIT_DEAL = 3;
const BETTING = 4;
const AWAIT_SETTLE = 5;

export interface RescueKey {
  label: string;
  address: Address;
  seated: boolean;
  leaving: boolean;
  /** Lobby balance in the vault, wei. */
  lobby: bigint;
}

export interface RescueHand {
  id: bigint;
  phase: number;
  /** The hand's last progress, unix seconds of block.timestamp. */
  lastProgress: number;
  /** The seat to act asked to leave: `timeout` is accepted at once. */
  actorLeaving: boolean;
}

/** A seat held by an owner that is not one of the run's keys (an outside player of an open table). Only its seat is freed; its lobby balance is never touched. */
export interface RescueOutside {
  seat: number;
  owner: Address;
  leaving: boolean;
}

export interface RescueState {
  /** Now on the chain's clock, unix seconds (the wall clock on the real chain; the latest block's stamp on the fork). */
  nowSeconds: number;
  hand: RescueHand | null;
  timeouts: { act: number; seed: number; settle: number };
  keys: readonly RescueKey[];
  unswept: bigint;
  /** Settled hand fees the relayer has not claimed. */
  unclaimedFees: bigint;
  /** Seats of outside owners; absent when the run has none. */
  outside?: readonly RescueOutside[];
}

export type RescueStep =
  | { kind: "leave"; label: string }
  | { kind: "removeSeat"; seat: number; owner: Address }
  | { kind: "timeout" }
  | { kind: "void" }
  | { kind: "withdraw"; label: string; amount: bigint }
  | { kind: "sweepRake" }
  | { kind: "claimFees" }
  | { kind: "wait"; seconds: number; why: string }
  | { kind: "done" };

/** Seconds still to wait (clock margin included) before the contract allows the call for this hand; 0 when it is allowed now. */
export function secondsToWait(state: RescueState): number {
  const hand = state.hand;
  if (hand === null) return 0;
  const needed = hand.phase === BETTING ? (hand.actorLeaving ? 0 : state.timeouts.act) : hand.phase === OPENED ? state.timeouts.seed : state.timeouts.settle;
  return secondsLeft(hand.lastProgress, needed, state.nowSeconds);
}

/**
 * The next call, in this order:
 * 1. A key still seated asks to leave. With a hand open it is marked leaving (and its turn can then be timed out at once); with none it is paid.
 *    With no hand open, every outside owner's seat is then dropped by the relayer key (`removeSeat`). Never during a hand: the contract
 *    refuses it for a dealt-in seat, and on an earlier deployment it marks the seat, which can then be timed out at once, so the
 *    outside player would lose its time to act (the audit reports that, see removeSeatProblems).
 * 2.An open hand is moved on or voided as soon as the contract allows it: `timeout` in Betting, `voidHand` in the other phases
 *    (after the seed timeout in Opened, the settle timeout in Blinds, AwaitDeal and AwaitSettle; all in seconds). Until then, wait.
 * 3. With no hand open, each lobby balance is withdrawn by its owner.
 * 4. Unswept rake is swept to the treasury by the relayer key.
 * 5. Unclaimed hand fees are claimed by the relayer key (they come back to it, and from there to the test wallet in the sweep-back).
 */
export function nextStep(state: RescueState): RescueStep {
  const seated = state.keys.find((k) => k.seated && !k.leaving);
  if (seated !== undefined) return { kind: "leave", label: seated.label };
  // An outside owner cannot be asked to leave by the rescue: the relayer key drops the seat, exactly as the owner's own leave would. The stack goes to the owner's lobby balance.
  const outside = (state.outside ?? []).find((o) => !o.leaving);
  if (outside !== undefined && state.hand === null) return { kind: "removeSeat", seat: outside.seat, owner: outside.owner };
  if (state.hand !== null) {
    const phase = state.hand.phase;
    const seconds = secondsToWait(state);
    const known = phase === BETTING || phase === OPENED || phase === BLINDS || phase === AWAIT_DEAL || phase === AWAIT_SETTLE;
    if (!known) return { kind: "wait", seconds: 1, why: `hand ${state.hand.id} is open in phase ${phase}, which the rescue does not move` };
    if (seconds > 0) return { kind: "wait", seconds, why: `hand ${state.hand.id} in phase ${phase}: the contract allows ${phase === BETTING ? "timeout" : "voidHand"} in about ${seconds} s` };
    return phase === BETTING ? { kind: "timeout" } : { kind: "void" };
  }
  const owed = state.keys.find((k) => k.lobby > 0n);
  if (owed !== undefined) return { kind: "withdraw", label: owed.label, amount: owed.lobby };
  if (state.unswept > 0n) return { kind: "sweepRake" };
  if (state.unclaimedFees > 0n) return { kind: "claimFees" };
  return { kind: "done" };
}

/** What is still held in the contracts for the keys, for the closing line of each key. */
export function leftOver(state: RescueState, label: string): string | null {
  const key = state.keys.find((k) => k.label === label);
  if (key === undefined) return null;
  const parts: string[] = [];
  if (key.seated) parts.push(key.leaving ? "its seat is marked leaving and is paid when the open hand ends" : "it is still seated");
  if (key.lobby > 0n) parts.push(`${key.lobby} wei in its lobby balance`);
  return parts.length === 0 ? null : parts.join("; ");
}
