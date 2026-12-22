import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computePayouts } from "../../src/index.js";

const sum = (xs: readonly bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);

const inputArb = fc
  .integer({ min: 2, max: 9 })
  .chain((n) =>
    fc.record({
      committed: fc.array(fc.integer({ min: 1, max: 500 }), { minLength: n, maxLength: n }),
      foldedBits: fc.array(fc.boolean(), { minLength: n, maxLength: n }),
      scores: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: n, maxLength: n }),
      rakeBps: fc.constantFrom(0, 100, 500, 1000, 5000),
      rakeCap: fc.integer({ min: 0, max: 60 }),
      flopDealt: fc.boolean(),
    }),
  )
  // A seat that put in the most chips cannot be folded: the engine never folds the last actor,
  // and buildPots needs an unfolded payer at every level.
  .map((r) => {
    const committed = r.committed.map(BigInt);
    const top = committed.indexOf(committed.reduce((a, b) => (a > b ? a : b)));
    const folded = r.foldedBits.map((f, i) => f && i !== top);
    return { ...r, committed, folded };
  });

describe("computePayouts pots", () => {
  it("pot awards add up to each seat's payout, and pots plus rake plus uncalled equal the chips committed", () => {
    fc.assert(
      fc.property(inputArb, (r) => {
        const result = computePayouts({
          committed: r.committed,
          folded: r.folded,
          scores: r.scores,
          rakeBps: r.rakeBps,
          rakeCap: BigInt(r.rakeCap),
          flopDealt: r.flopDealt,
        });
        const fromPots = r.committed.map(() => 0n);
        for (const pot of result.pots) {
          expect(sum(pot.winners.map((w) => w.amount))).toBe(pot.amount);
          for (const w of pot.winners) fromPots[w.pos] = (fromPots[w.pos] as bigint) + w.amount;
        }
        const extra = result.payouts.map((p, i) => p - (fromPots[i] as bigint));
        expect(extra.every((x) => x >= 0n)).toBe(true);
        expect(sum(extra)).toBe(result.uncalled);
        expect(extra.filter((x) => x > 0n).length).toBeLessThanOrEqual(1);
        expect(sum(result.pots.map((p) => p.amount)) + result.rake + result.uncalled).toBe(sum(r.committed));
      }),
      { numRuns: 500 },
    );
  });
});
