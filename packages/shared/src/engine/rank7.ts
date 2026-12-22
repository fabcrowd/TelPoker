// Seven-card ranking, shared by the engine, the server and the Adiri reference tests.
// Deliberately naive and independent of the Solidity evaluator: brute force over
// the 21 five-card subsets, each ranked by a plain readable 5-card function.
//
// Card: 0..51, rank = card % 13 (0 = deuce ... 12 = ace), suit = floor(card / 13).
// Score: (category << 20) | (r1 << 16) | (r2 << 12) | (r3 << 8) | (r4 << 4) | r5.
// Category: 0 high card, 1 pair, 2 two pair, 3 trips, 4 straight, 5 flush,
// 6 full house, 7 quads, 8 straight flush.

export const HIGH_CARD = 0;
export const PAIR = 1;
export const TWO_PAIR = 2;
export const TRIPS = 3;
export const STRAIGHT = 4;
export const FLUSH = 5;
export const FULL_HOUSE = 6;
export const QUADS = 7;
export const STRAIGHT_FLUSH = 8;

const ACE = 12;
const WHEEL_TOP = 3; // the five, the top rank of A-2-3-4-5

export const rankOf = (card: number): number => card % 13;
export const suitOf = (card: number): number => Math.floor(card / 13);

function pack(category: number, ranks: readonly number[]): number {
  let score = category << 20;
  for (let i = 0; i < 5; i++) {
    score |= (ranks[i] ?? 0) << (16 - 4 * i);
  }
  return score >>> 0;
}

/** Top rank of a straight made of these five distinct ranks, or -1 if not a straight. */
function straightTop(ranksDesc: readonly number[]): number {
  const [a, b, c, d, e] = ranksDesc;
  if (a === undefined || b === undefined || c === undefined || d === undefined || e === undefined) return -1;
  if (a - b === 1 && b - c === 1 && c - d === 1 && d - e === 1) return a;
  if (a === ACE && b === 3 && c === 2 && d === 1 && e === 0) return WHEEL_TOP;
  return -1;
}

export function rank5(cards: readonly number[]): number {
  if (cards.length !== 5) throw new Error("rank5 needs exactly 5 cards");
  const ranksDesc = cards.map(rankOf).sort((x, y) => y - x);
  const isFlush = cards.every((c) => suitOf(c) === suitOf(cards[0] as number));

  const counts = new Map<number, number>();
  for (const r of ranksDesc) counts.set(r, (counts.get(r) ?? 0) + 1);
  // Groups ordered by multiplicity, then rank, both descending.
  const groups = [...counts.entries()].sort((x, y) => y[1] - x[1] || y[0] - x[0]);
  const shape = groups.map(([, n]) => n).join("");
  const tieBreak = groups.map(([r]) => r);

  const top = counts.size === 5 ? straightTop(ranksDesc) : -1;

  if (top >= 0 && isFlush) return pack(STRAIGHT_FLUSH, [top]);
  if (shape === "41") return pack(QUADS, tieBreak);
  if (shape === "32") return pack(FULL_HOUSE, tieBreak);
  if (isFlush) return pack(FLUSH, ranksDesc);
  if (top >= 0) return pack(STRAIGHT, [top]);
  if (shape === "311") return pack(TRIPS, tieBreak);
  if (shape === "221") return pack(TWO_PAIR, tieBreak);
  if (shape === "2111") return pack(PAIR, tieBreak);
  return pack(HIGH_CARD, ranksDesc);
}

/** Best five-card score among all subsets of the given 5 to 7 cards. */
export function rank7(cards: readonly number[]): number {
  if (cards.length < 5 || cards.length > 7) throw new Error("rank7 needs 5 to 7 cards");
  let best = -1;
  for (let mask = 0; mask < 1 << cards.length; mask++) {
    const hand = cards.filter((_, i) => (mask >> i) & 1);
    if (hand.length === 5) best = Math.max(best, rank5(hand));
  }
  return best;
}
