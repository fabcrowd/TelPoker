import type { ExitStatus } from "./exits";

export interface ForceExitFacts {
  /** Whether the player holds a seat at the table on the chain; null when unknown. */
  seated: boolean | null;
  /** Whether the chain holds the player's leave request; null when unknown. */
  leaving: boolean | null;
  /** Whether a hand is open at the table; null when unknown. */
  handOpen: boolean | null;
}

export const UNKNOWN_FORCE_EXIT: ForceExitFacts = { seated: null, leaving: null, handOpen: null };

/**
 * Why the contract would refuse `forceExit` now, or null when nothing known stands in the way. The order is the contract's own
 * (HandLedger.forceExit): NotSeated, NotLeaving, NotInHand, NotVoidable. An unknown fact never blocks: the chain decides.
 */
export function forceExitRefusal(facts: ForceExitFacts, status: ExitStatus): string | null {
  if (facts.seated === false) return "The chain shows no seat of yours at this table, so there is nothing to force.";
  if (facts.leaving === false) return "Press Leave from my wallet first. The contract refuses a force exit until the chain shows your leave request.";
  if (facts.handOpen === false) return "There is no open hand to void. Between hands, Leave from my wallet is enough.";
  if (status.state === "none") return "The contract refuses a force exit while players are betting. If the table service has stopped, use Time out this turn above until the betting is over.";
  if (status.state === "wait") return "The contract refuses a force exit until the hand has made no progress for its full timeout.";
  return null;
}
