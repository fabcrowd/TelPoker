import type { LegalView } from "@telcoinpoker/shared";

/** A choice made while waiting for the turn. `amount` is the call the player saw when queueing a call (wei text). */
export type PreAction = { kind: "fold" } | { kind: "checkfold" } | { kind: "check" } | { kind: "call"; amount: string } | { kind: "callany" };

export type PreResult = { action: 0 | 1 | 2; label: string } | null;

/** A pre-action with the hand and street it was queued on. */
export interface QueuedPre {
  pre: PreAction;
  handId: string;
  street: number;
}

/** The queued choice while its own hand and street last, else null: a new card can change what the player wants. */
export const livePre = (queued: QueuedPre | null, hand: { handId: string; street: number } | null): PreAction | null =>
  queued !== null && hand !== null && queued.handId === hand.handId && queued.street === hand.street ? queued.pre : null;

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
