import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { computePayouts, foldedFromMask, foldedToMask } from "../../src/index.js";

interface Fixture {
  name: string;
  committed: number[];
  foldedMask: number;
  scores: number[];
  rakeBps: number;
  rakeCap: number;
  flopDealt: boolean;
  payouts: number[];
  rake: number;
  uncalled: number;
}

const file = new URL("../../../../contracts/test/vectors/pots.handcalc.json", import.meta.url);
const fixtures = (JSON.parse(readFileSync(file, "utf8")) as { fixtures: Fixture[] }).fixtures;

describe("computePayouts against the hand-calculated fixtures", () => {
  it("loads the fixtures", () => {
    expect(fixtures.length).toBe(11);
  });

  for (const f of fixtures) {
    it(f.name, () => {
      const result = computePayouts({
        committed: f.committed.map(BigInt),
        folded: foldedFromMask(f.foldedMask, f.committed.length),
        scores: f.scores,
        rakeBps: f.rakeBps,
        rakeCap: BigInt(f.rakeCap),
        flopDealt: f.flopDealt,
      });
      expect(result.payouts).toEqual(f.payouts.map(BigInt));
      expect(result.rake).toBe(BigInt(f.rake));
      expect(result.uncalled).toBe(BigInt(f.uncalled));
    });
  }
});

describe("folded mask helpers", () => {
  it("round trips", () => {
    expect(foldedToMask(foldedFromMask(0b10110, 5))).toBe(0b10110);
  });
});
