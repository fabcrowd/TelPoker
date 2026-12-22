import { describe, expect, it } from "vitest";
import vectors from "../../../../contracts/test/vectors/pots.handcalc.json";
import { livePots, potSplitText, type LiveSeat } from "./livePots";

const E = 10n ** 18n;
const live = (committed: number, over: Partial<LiveSeat> = {}): LiveSeat => ({ committed: BigInt(committed), folded: false, allIn: false, ...over });

/** A finished fixture as live seats: whoever has not folded and put in less than the most is all in. */
function seatsOf(f: (typeof vectors.fixtures)[number]): LiveSeat[] {
  const top = Math.max(...f.committed);
  return f.committed.map((c, i) => {
    const folded = ((f.foldedMask >> i) & 1) === 1;
    return live(c, { folded, allIn: !folded && c < top });
  });
}

// Pots before rake, worked out by hand from the committed amounts of each fixture.
const POTS: Record<string, bigint[]> = {
  F1: [200n], F2: [60n], F3: [150n, 300n], F4: [30n, 980n], F5: [21n], F6: [120n, 120n], F7: [300n, 400n], F8: [120n, 120n], F9: [120n], F10: [120n, 40n], F11: [160n, 140n],
};

describe("livePots against the hand-calculated fixtures", () => {
  for (const f of vectors.fixtures) {
    it(f.name, () => {
      const { pots, uncalled } = livePots(seatsOf(f));
      expect(uncalled).toBe(BigInt(f.uncalled));
      expect(pots).toEqual(POTS[f.name.split(" ")[0]!]);
      const paid = f.payouts.reduce((a, b) => a + b, 0);
      expect(pots.reduce((a, b) => a + b, 0n) + uncalled).toBe(BigInt(paid + f.rake));
    });
  }
});

describe("livePots during a hand", () => {
  it("keeps uneven bets without an all-in in one pot", () => {
    expect(livePots([live(1), live(2), live(6)]).pots).toHaveLength(1);
  });
  it("opens no side pot for a raise over an all-in until someone calls it", () => {
    const shove = live(100, { allIn: true });
    expect(livePots([shove, live(300), live(20)])).toEqual({ pots: [220n], uncalled: 200n });
    expect(livePots([shove, live(300), live(300)])).toEqual({ pots: [300n, 400n], uncalled: 0n });
  });
  it("is empty before any chips are in", () => {
    expect(livePots([live(0), live(0)])).toEqual({ pots: [], uncalled: 0n });
    expect(livePots([])).toEqual({ pots: [], uncalled: 0n });
  });
});

describe("potSplitText", () => {
  it("shows only for two or more pots, and adds further side pots together", () => {
    expect(potSplitText([3n * E])).toBeNull();
    expect(potSplitText([3n * E, 4n * E])).toBe("Main 3.00 · Side 4.00");
    expect(potSplitText([3n * E, 4n * E, E])).toBe("Main 3.00 · Sides 5.00");
  });
});
