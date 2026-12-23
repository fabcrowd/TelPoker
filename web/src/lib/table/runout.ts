import type { PublicTableState } from "@telcoinpoker/shared";
import { motionMult, motionSpeed, TIMES, type MotionMode } from "./motion";

/** How long each run-out card waits face down (UI-DESIGN 5.8 and 6; Cinematic from the prototype). */
export const SWEAT_MS: Record<MotionMode, number> = { off: 0, fast: 250, normal: 700, cinematic: 1100 };
const FLOP_CARDS = 3;
/** Time to read the tabled hands before the first card comes. */
const TABLED_READ_MS = 500;

/** True when the hand has an all-in and nobody left who could bet against anybody: the rest of the board runs out. */
export function bettingClosed(state: PublicTableState | null): boolean {
  if (!state?.hand || state.hand.turn !== null) return false;
  const live = state.seats.filter((s) => s.inHand && !s.folded);
  return live.length > 1 && live.some((s) => s.allIn) && live.filter((s) => !s.allIn).length <= 1;
}

export interface RunoutPlan {
  /** When each new board card turns over, in milliseconds from now. Before that it lies face down for `sweatMs` at most. */
  cards: { index: number; turnAt: number }[];
  sweatMs: number;
  /** When everything has turned; 0 when there is nothing to play. */
  totalMs: number;
}

/** The timetable of a run-out: the tabled hands first, then the flop card by card, the turn and the river. All zero without motion. */
export function runoutPlan(fromCards: number, toCards: number, tabledHands: number): RunoutPlan {
  const mult = motionMult();
  const sweatMs = SWEAT_MS[motionSpeed()];
  if (mult <= 0 || sweatMs <= 0) return { cards: [], sweatMs: 0, totalMs: 0 };
  const cards: RunoutPlan["cards"] = [];
  let at = tabledHands > 0 ? (tabledHands * TIMES.tableStagger + TIMES.cardTurn + TABLED_READ_MS) * mult : 0;
  for (let next = fromCards; next < toCards; ) {
    const count = next < FLOP_CARDS ? FLOP_CARDS - next : 1;
    for (let k = 0; k < count; k++) cards.push({ index: next + k, turnAt: at + sweatMs + k * TIMES.boardStagger * mult });
    at += sweatMs + ((count - 1) * TIMES.boardStagger + TIMES.cardTurn) * mult;
    next += count;
  }
  return { cards, sweatMs, totalMs: at };
}

const tabledHands = (state: PublicTableState): number => state.seats.filter((s) => s.hole !== undefined).length;

/** What `next` adds to `prev` when the board runs out between them; null for any other step of the hand. */
export function runoutStep(prev: PublicTableState | null, next: PublicTableState | null): { from: number; to: number; tabled: number } | null {
  if (!prev?.hand || !next?.hand || prev.hand.handId !== next.hand.handId || !bettingClosed(next)) return null;
  const from = prev.hand.board.length;
  const to = next.hand.board.length;
  const tabled = tabledHands(prev) === 0 ? tabledHands(next) : 0;
  return to > from || tabled > 0 ? { from, to, tabled } : null;
}

/** How long the page plays the step from `prev` to `next` before it may show anything newer. */
export function runoutMs(prev: PublicTableState | null, next: PublicTableState | null): number {
  const step = runoutStep(prev, next);
  return step === null ? 0 : runoutPlan(step.from, step.to, step.tabled).totalMs;
}
