import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { rank5, rank7 } from "../../../src/reference/rank7.js";

// "Ah Kd" -> card ints. rank = index in 23456789TJQKA, suit = index in cdhs.
function hand(text: string): number[] {
  return text.split(" ").map((c) => {
    const rank = "23456789TJQKA".indexOf(c[0] as string);
    const suit = "cdhs".indexOf(c[1] as string);
    if (rank < 0 || suit < 0) throw new Error(`bad card ${c}`);
    return suit * 13 + rank;
  });
}

// Expected scores are written by hand as 0x{category}{r1}{r2}{r3}{r4}{r5},
// one hex digit per rank (2=0, 3=1, ... T=8, J=9, Q=A, K=B, A=C).
const CASES: [string, string, number][] = [
  ["high card", "Ah Kd 9c 5s 3h", 0x0cb731],
  ["pair", "9h 9d Ac 5s 3d", 0x17c310],
  ["two pair", "Kh Kd 4c 4s 9h", 0x2b2700],
  ["trips", "7h 7d 7c Ks 2h", 0x35b000],
  ["wheel", "Ah 2d 3c 4s 5h", 0x430000],
  ["broadway", "Ah Kd Qc Js Th", 0x4c0000],
  ["six-high straight", "2h 3d 4c 5s 6h", 0x440000],
  ["flush", "Ah Jh 9h 5h 3h", 0x5c9731],
  ["full house", "Qh Qd Qc 4s 4h", 0x6a2000],
  ["quads", "9h 9d 9c 9s Ah", 0x77c000],
  ["straight flush", "9h 8h 7h 6h 5h", 0x870000],
  ["steel wheel", "Ah 2h 3h 4h 5h", 0x830000],
  ["royal flush", "Ah Kh Qh Jh Th", 0x8c0000],
  ["pair kicker K", "Ah Ad Kc 5s 3h", 0x1cb310],
  ["pair kicker Q", "As Ac Qd 5h 3d", 0x1ca310],
  ["two pair A and 2", "Ah Ad 2c 2s Kh", 0x2c0b00],
  ["two pair K and Q", "Kh Kd Qc Qs Ah", 0x2bac00],
  ["7 cards royal", "Ah Kh Qh Jh Th 2c 3d", 0x8c0000],
  ["7 cards wheel beats pair of fives", "Ah 2d 3c 4s 5h 5d 9c", 0x430000],
  ["7 cards straight flush beats ace flush", "9h 8h 7h 6h 5h Ah Kh", 0x870000],
  ["7 cards two trips make a full house", "Kh Kd Kc 3s 3h 3d 2c", 0x6b1000],
  ["7 cards three pairs, best kicker", "Ah Ad Kc Ks Qh Qd 2c", 0x2cba00],
  ["7 cards quads with trips kicker", "9h 9d 9c 9s 5h 5d 5c", 0x773000],
  ["7 cards flush beats straight", "2h 4h 6h 8h Th 3d 5c", 0x586420],
  ["7 cards six suited cards use the top five", "Ah Kh 9h 7h 5h 3h 2c", 0x5cb753],
  ["7 cards six-high beats wheel", "Ah 2d 3c 4s 5h 6d Kc", 0x440000],
  ["7 cards high card", "Ah Kd Qc Jc 9s 4h 2d", 0x0cba97],
  ["7 cards straight with a pair", "Th 9d 8c 7s 6h 6d 2c", 0x480000],
  ["7 cards trips with two kickers", "8h 8d 8c Ah Kd 2c 3s", 0x36cb00],
  ["7 cards pair with three kickers", "5h 5d Ac Kd 9s 4h 2c", 0x13cb70],
  ["7 cards double trips A over K", "Ah Ad Ac Kh Kd Kc 2s", 0x6cb000],
  ["7 cards quads, ace over king kicker", "2h 2d 2c 2s Ah Kd Qc", 0x70c000],
];

describe("reference rank7 (hand-written expected scores)", () => {
  it.each(CASES)("%s", (_name, cards, expected) => {
    expect(rank7(hand(cards))).toBe(expected);
  });

  it("rank5 and rank7 agree on a five-card hand", () => {
    expect(rank5(hand("Ah 2d 3c 4s 5h"))).toBe(rank7(hand("Ah 2d 3c 4s 5h")));
  });

  it("different suits with the same ranks tie", () => {
    expect(rank7(hand("Ah Kd Qc Jc 9s 4h 2d"))).toBe(rank7(hand("Ad Kc Qh Js 9h 4s 2c")));
  });

  it("orders the categories and kickers", () => {
    expect(rank7(hand("Ah Ad Kc 5s 3h"))).toBeGreaterThan(rank7(hand("As Ac Qd 5h 3d")));
    expect(rank7(hand("Ah 2d 3c 4s 5h"))).toBeLessThan(rank7(hand("2h 3d 4c 5s 6h")));
    expect(rank7(hand("Ah Ad Ac Kh Kd"))).toBeGreaterThan(rank7(hand("Ah Kh Qh Jh 9h")));
  });
});

describe("reference rank7 properties", () => {
  const sevenCards = fc.shuffledSubarray(
    Array.from({ length: 52 }, (_, i) => i),
    { minLength: 7, maxLength: 7 },
  );

  it("score is invariant under card order", () => {
    fc.assert(
      fc.property(sevenCards, (cards) => {
        const reversed = [...cards].reverse();
        const rotated = [...cards.slice(3), ...cards.slice(0, 3)];
        const base = rank7(cards);
        return rank7(reversed) === base && rank7(rotated) === base;
      }),
      { numRuns: 200 },
    );
  });

  it("score stays in the category range 0..8", () => {
    fc.assert(
      fc.property(sevenCards, (cards) => {
        const score = rank7(cards);
        return score >>> 20 <= 8 && score >= 0;
      }),
      { numRuns: 200 },
    );
  });
});
