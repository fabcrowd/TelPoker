import type { HandResultSeat, PublicHandView } from "@telcoinpoker/shared";

/** A hand as it lies on the table: null is a card that stays face down. */
export type TableCards = readonly [number | null, number | null];

/** Which cards of a finished hand the table sees. A server without muck and show turns up every hand that was not folded. */
export function shownOf(row: HandResultSeat): readonly [boolean, boolean] {
  if (row.hole === null) return [false, false];
  return row.shown ?? [!row.folded, !row.folded];
}

export const wholeHandShown = (row: HandResultSeat): boolean => shownOf(row).every(Boolean);

/** The cards to lay face up at the seat, or null when the whole hand is mucked. */
export function cardsOnTable(row: HandResultSeat): TableCards | null {
  const [a, b] = shownOf(row);
  return row.hole !== null && (a || b) ? [a ? row.hole[0] : null, b ? row.hole[1] : null] : null;
}

/** A hand that went to the end and stayed face down: a beaten hand, or a winner whom everyone folded to. */
export const isMucked = (row: HandResultSeat): boolean => !row.folded && row.hole !== null && cardsOnTable(row) === null;

/** Whether the hole cards have been dealt: the blinds are posted in the same burst, so the first confirmed step says so. */
export function holeDealt(hand: PublicHandView | null): boolean {
  if (hand === null || hand.stage === "opening" || hand.stage === "seeds") return false;
  if (hand.board.length > 0) return true;
  // Confirmed blinds count in the stage "dealing" too: a hand whose blinds put a player all in never gets to a betting turn.
  return hand.actions === undefined ? hand.stage !== "dealing" : hand.actions.length > 0;
}
