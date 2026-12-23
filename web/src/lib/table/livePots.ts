import { unitText } from "./amounts";

export interface LiveSeat {
  /** Chips committed in the whole hand (wei). */
  committed: bigint;
  folded: boolean;
  allIn: boolean;
}

export interface LivePots {
  /** Main pot first, then the side pots, before rake. */
  pots: bigint[];
  /** The part of the highest commitment nobody has matched: in no pot, and it returns to its owner if nobody calls. */
  uncalled: bigint;
}

const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const descending = (a: bigint, b: bigint): number => (a === b ? 0 : a > b ? -1 : 1);

/**
 * The pots of a hand in progress, split as PLAN 3.12 settles them: a layer ends at every all-in amount, and a layer that only folded
 * seats paid into belongs to the pot below it. Bets still open without an all-in stay in one pot.
 */
export function livePots(seats: readonly LiveSeat[]): LivePots {
  const [top = 0n, matched = 0n] = seats.map((s) => s.committed).sort(descending);
  const called = seats.map((s) => ({ ...s, committed: smaller(s.committed, matched) }));
  const caps = [...new Set([...called.filter((s) => s.allIn && !s.folded).map((s) => s.committed), matched])].sort(descending).reverse();
  const pots: bigint[] = [];
  let floor = 0n;
  for (const cap of caps) {
    const layer = called.reduce((sum, s) => sum + smaller(s.committed, cap) - smaller(s.committed, floor), 0n);
    const contested = called.some((s) => !s.folded && s.committed > floor);
    floor = cap;
    if (layer === 0n) continue;
    if (contested || pots.length === 0) pots.push(layer);
    else pots.push(pots.pop()! + layer);
  }
  return { pots, uncalled: top - matched };
}

/** "Main 3.00 · Side 4.00" for two pots; further side pots are added together so the line keeps its place. Null for one pot. */
export function potSplitText(pots: readonly bigint[], format: (wei: bigint) => string = unitText): string | null {
  const [main, ...sides] = pots;
  if (main === undefined || sides.length === 0) return null;
  return `Main ${format(main)} · ${sides.length === 1 ? "Side" : "Sides"} ${format(sides.reduce((a, b) => a + b, 0n))}`;
}
