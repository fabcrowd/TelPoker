import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { extractFacts } from "../../src/stats/facts";
import { addFacts, emptySums, toPlayerStats } from "../../src/stats/ratios";
import { createRng, generateHand } from "../../src/stats/synthetic";
import { assertHandRecord } from "../../src/stats/validate";
import type { HandRecord, StatSums } from "../../src/stats/types";

const addr = (i: number): `0x${string}` => `0x${i.toString(16).padStart(40, "0")}`;
const ENDED = new Date("2026-12-20T00:00:00.000Z");

function make(seed: number, count: number, bb = 1_000_000_000_000_000_000n): HandRecord {
  return generateHand(createRng(seed), {
    handId: `h-${seed}`,
    tableId: "t1",
    endedAt: ENDED,
    bigBlindWei: bb,
    players: Array.from({ length: count }, (_, i) => addr(i + 1)),
  });
}

describe("generateHand properties", () => {
  it("produces valid, chip-conserving records with consistent facts", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), fc.integer({ min: 2, max: 9 }), (seed, count) => {
        const h = make(seed, count);
        assertHandRecord(h);
        const facts = extractFacts(h);
        expect(facts).toHaveLength(count);
        expect(facts.reduce((s, f) => s + f.netWei, 0n) + h.rakeWei).toBe(0n);
        for (const f of facts) {
          if (f.pfr) expect(f.vpip).toBe(true);
          if (f.threeBet) expect(f.threeBetOpp).toBe(true);
          if (f.cbet) expect(f.cbetOpp).toBe(true);
          if (f.wonAtShowdown) expect(f.wentToShowdown).toBe(true);
          if (f.wentToShowdown) expect(f.sawFlop).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });

  it("takes no rake when the flop is not dealt", () => {
    for (let seed = 0; seed < 300; seed++) {
      const h = make(seed, 2 + (seed % 8));
      if (h.lastStreetDealt === "preflop") expect(h.rakeWei).toBe(0n);
    }
  });

  it("keeps every ratio null or within [0, 1] over 2000 hands", () => {
    const rng = createRng(20261220);
    const perPlayer = new Map<string, StatSums>();
    for (let i = 0; i < 2000; i++) {
      const count = rng.int(2, 9);
      const h = generateHand(rng, {
        handId: `p-${i}`,
        tableId: "t1",
        endedAt: ENDED,
        bigBlindWei: BigInt(rng.int(1, 5)) * 1_000_000_000_000_000_000n,
        players: Array.from({ length: count }, (_, k) => addr(((i + k) % 12) + 1)),
      });
      for (const f of extractFacts(h)) {
        perPlayer.set(f.player, addFacts(perPlayer.get(f.player) ?? emptySums(), f));
      }
    }
    expect(perPlayer.size).toBe(12);
    for (const sums of perPlayer.values()) {
      const stats = toPlayerStats(sums);
      for (const key of ["vpip", "pfr", "threeBet", "cbet", "wtsd", "wsd", "wwsf"] as const) {
        const v = stats[key];
        if (v !== null) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
