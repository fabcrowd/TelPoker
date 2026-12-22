import { rank7 } from "@telcoinpoker/shared";

const NAMES = ["High card", "Pair", "Two pair", "Three of a kind", "Straight", "Flush", "Full house", "Four of a kind", "Straight flush"] as const;
export const RANK_WORDS = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "jack", "queen", "king", "ace"] as const;

/** The category of the best hand among 5 to 7 cards the viewer can see, from the shared engine's ranking. Null with fewer than five cards. */
export function handCategory(cards: readonly number[]): number | null {
  if (cards.length < 5 || cards.length > 7) return null;
  return rank7(cards) >> 20;
}

/** "Pair", "Flush", "Royal flush"... for the best hand in `cards`; null when fewer than five cards are public to the viewer. */
export function handName(cards: readonly number[]): string | null {
  const score = cards.length < 5 || cards.length > 7 ? null : rank7(cards);
  if (score === null) return null;
  const category = score >> 20;
  if (category === 8 && (score >> 16) % 16 === 12) return "Royal flush";
  return NAMES[category] ?? null;
}

const ARTICLE = /^(Pair|Flush|Straight|Full house|Royal flush)/;
/** "a flush", "two pair": the phrase used in "wins 4.00 with a flush". */
export const handPhrase = (name: string): string => (ARTICLE.test(name) ? "a " : "") + name[0]!.toLowerCase() + name.slice(1);

const SINGULAR = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "jack", "queen", "king", "ace"] as const;
const PLURAL = ["twos", "threes", "fours", "fives", "sixes", "sevens", "eights", "nines", "tens", "jacks", "queens", "kings", "aces"] as const;
const WHEEL_TOP = 3;

/**
 * The full phrase for the best hand in 5 to 7 public cards, as the prototype words it: "a pair of kings", "two pair, aces and nines",
 * "three of a kind, sevens", "a straight, nine high", "a flush, king high", "a full house, tens over fours", "four of a kind, jacks",
 * "a straight flush, nine high", "a royal flush". Null with fewer than five cards.
 */
export function handDescription(cards: readonly number[]): string | null {
  if (cards.length < 5 || cards.length > 7) return null;
  const score = rank7(cards);
  const r = (i: number): number => (score >> (16 - 4 * i)) & 15;
  const one = (rank: number): string => SINGULAR[rank] ?? "?";
  const many = (rank: number): string => PLURAL[rank] ?? "?";
  switch (score >> 20) {
    case 0:
      return `${one(r(0))} high`;
    case 1:
      return `a pair of ${many(r(0))}`;
    case 2:
      return `two pair, ${many(r(0))} and ${many(r(1))}`;
    case 3:
      return `three of a kind, ${many(r(0))}`;
    case 4:
      return `a straight, ${one(r(0) === WHEEL_TOP ? WHEEL_TOP : r(0))} high`;
    case 5:
      return `a flush, ${one(r(0))} high`;
    case 6:
      return `a full house, ${many(r(0))} over ${many(r(1))}`;
    case 7:
      return `four of a kind, ${many(r(0))}`;
    default:
      return r(0) === 12 ? "a royal flush" : `a straight flush, ${one(r(0))} high`;
  }
}

/** The description as a title, for the "Your hand" block: "Pair of kings", "Flush, king high", "Ace high". */
export function handTitle(cards: readonly number[]): string | null {
  const text = handDescription(cards);
  if (text === null) return null;
  const bare = text.replace(/^a /, "");
  return bare[0]!.toUpperCase() + bare.slice(1);
}
