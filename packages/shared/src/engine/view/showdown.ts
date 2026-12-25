// Which hands lie face up at the end of a hand. It decides nothing about money: the contract ranks every live hand at settle, and a
// mucked hand that wins is still paid. The rest stays mucked at the table until its player shows it.
import type { HandActionView } from "../../api/table.js";
import { LAST_STREET, type HandState } from "../types.js";

/** True when an all-in leaves nobody who could bet against anybody: at least two live hands, and at most one of them with chips. */
export function allInRunOut(engine: HandState): boolean {
  const live = engine.seatNumbers.map((_, pos) => pos).filter((pos) => engine.folded[pos] !== true);
  const withChips = live.filter((pos) => (engine.stacks[pos] as bigint) > 0n).length;
  return live.length > 1 && withChips < live.length && withChips <= 1;
}

/** The seat number that made the last bet or raise on the river, or null when the river was checked through. */
function lastRiverAggressor(actions: readonly HandActionView[]): number | null {
  let highest = 0n;
  let seat: number | null = null;
  for (const a of actions) {
    if (a.street !== LAST_STREET || BigInt(a.to) <= highest) continue;
    highest = BigInt(a.to);
    seat = a.seat;
  }
  return seat;
}

export interface ShowdownInput {
  /** The hand before the settle: who folded, the stacks, the button. */
  engine: HandState;
  /** Per position, higher is better; any value for a folded seat. */
  scores: readonly number[];
  /** Positions that won a part of a pot. A bet that came back uncalled is no win. */
  potWinners: ReadonlySet<number>;
  actions: readonly HandActionView[];
}

/**
 * Per position, whether the rules of poker turn the hand face up. Nobody shows when everyone else folded. In an all-in hand with no
 * more betting every live hand shows. Otherwise the last player to bet the river shows first, or the first live seat after the button
 * when nobody bet; each next hand shows only if it is at least as good as the best one shown, or wins a pot.
 */
export function shownAtShowdown({ engine, scores, potWinners, actions }: ShowdownInput): boolean[] {
  const count = engine.seatNumbers.length;
  const shown = engine.seatNumbers.map(() => false);
  const isLive = (pos: number): boolean => engine.folded[pos] !== true;
  if (shown.filter((_, pos) => isLive(pos)).length < 2) return shown;
  if (allInRunOut(engine)) return shown.map((_, pos) => isLive(pos));
  const aggressor = lastRiverAggressor(actions);
  const start = aggressor === null ? engine.buttonPos + 1 : engine.seatNumbers.indexOf(aggressor);
  let best = -Infinity;
  for (let i = 0; i < count; i++) {
    const pos = (start + i) % count;
    const score = scores[pos] as number;
    if (!isLive(pos) || (score < best && !potWinners.has(pos))) continue;
    shown[pos] = true;
    best = Math.max(best, score);
  }
  return shown;
}
