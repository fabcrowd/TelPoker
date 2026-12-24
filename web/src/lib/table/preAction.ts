import type { LegalView } from "@telcoinpoker/shared";

/** A choice made while waiting for the turn. `amount` is the call the player saw when queueing a call (wei text). */
export type PreAction = { kind: "fold" } | { kind: "checkfold" } | { kind: "check" } | { kind: "call"; amount: string } | { kind: "callany" };

export type PreResult = { action: 0 | 1 | 2; label: string } | null;

/** A pre-action with the hand, the street and the number of board cards it was queued on. */
export interface QueuedPre {
  pre: PreAction;
  handId: string;
  street: number;
  board: number;
}

/** True while the state names a street whose cards are not dealt yet: the server moves the street before the board grows. */
export const cardsDue = (hand: { street: number; board: readonly number[] }): boolean => hand.street > 0 && hand.board.length < hand.street + 2;

/**
 * The queued choice while its own hand, street and board last, else null: a new card can change what the player wants. The server
 * names the new street before its cards are dealt, so the board is part of it: a choice ticked during a deal ends when the card lands.
 */
export const livePre = (queued: QueuedPre | null, hand: { handId: string; street: number; board: readonly number[] } | null): PreAction | null =>
  queued !== null && hand !== null && queued.handId === hand.handId && queued.street === hand.street && queued.board === hand.board.length ? queued.pre : null;

/** What to send when the turn arrives, or null when the queued choice no longer applies (the bet changed). */
export function resolvePre(pre: PreAction, legal: LegalView): PreResult {
  if (pre.kind === "checkfold") return legal.check ? { action: 1, label: "Check" } : { action: 0, label: "Fold" };
  if (pre.kind === "check") return legal.check ? { action: 1, label: "Check" } : null;
  // Never folds a hand that could check for free.
  if (pre.kind === "fold") return legal.check ? null : { action: 0, label: "Fold" };
  if (pre.kind === "callany") return legal.check ? { action: 1, label: "Check" } : legal.call !== null ? { action: 2, label: "Call" } : null;
  return !legal.check && legal.call !== null && legal.call === pre.amount ? { action: 2, label: "Call" } : null;
}

/** While waiting: a queued check dies as soon as there is something to call, and a queued call dies when the amount to call changes. */
export function keepPre(pre: PreAction, owed: bigint): boolean {
  if (pre.kind === "check") return owed === 0n;
  if (pre.kind === "call") return owed > 0n && owed.toString() === pre.amount;
  return true;
}
