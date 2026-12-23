import { rank7, type HandResultView } from "@telcoinpoker/shared";
import { readPots } from "./serverFields";
import { wholeHandShown } from "./shownCards";
import { potWinners } from "./heldResult";

const BOARD_SIZE = 5;

/** Every way to take `size` of `cards`, in the order of the list. */
function* choose(cards: readonly number[], size: number): Generator<number[]> {
  if (size === 0) {
    yield [];
    return;
  }
  for (let i = 0; i + size <= cards.length; i++) {
    for (const rest of choose(cards.slice(i + 1), size - 1)) yield [cards[i]!, ...rest];
  }
}

/**
 * The five of the seven cards that make the best hand, by the shared engine's ranking; null before the river.
 * When two choices score the same, the one that uses more of the board wins, so a hand that plays the board lights the board.
 */
export function bestFive(hole: readonly number[], board: readonly number[]): number[] | null {
  if (board.length !== BOARD_SIZE) return null;
  const all = [...board, ...hole];
  const best = rank7(all);
  for (const five of choose(all, BOARD_SIZE)) if (rank7(five) === best) return five;
  return null;
}

/** The cards that won the hand: the best five of every pot's winner that lies face up. Null when there is none: no full board, a void, or a mucked winner. */
export function winningCards(result: HandResultView): ReadonlySet<number> | null {
  if (result.voided || result.board.length !== BOARD_SIZE) return null;
  const pots = readPots(result);
  const winners = new Set(pots ? pots.flatMap((p) => p.winners.map((x) => x.seat)) : potWinners(result).map((w) => w.seat));
  const cards = result.seats.flatMap((s) => (winners.has(s.seat) && s.hole && wholeHandShown(s) ? (bestFive(s.hole, result.board) ?? []) : []));
  return cards.length > 0 ? new Set(cards) : null;
}
