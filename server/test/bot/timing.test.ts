// The house bots' thinking time: shape checks over many seeded samples. The thresholds are rules of thumb, not measurements.
import { mulberry } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { THINK_TIME_MAX_MS, THINK_TIME_MIN_MS, thinkTime, type TurnInfo } from "../../src/bot/timing";

const easyFold: TurnInfo = { action: 0, street: 0, closeness: 0.02, atRisk: 0.01, potShare: 0.02 };
const freeCheck: TurnInfo = { action: 1, street: 1, closeness: 0.05, atRisk: 0, potShare: 0.1 };
const closeCall: TurnInfo = { action: 2, street: 1, closeness: 0.9, atRisk: 0.15, potShare: 0.25 };
const closeBigRiver: TurnInfo = { action: 2, street: 3, closeness: 0.95, atRisk: 0.8, potShare: 0.9 };
const worst: TurnInfo = { action: 3, street: 3, closeness: 1, atRisk: 1, potShare: 1 };

const N = 40_000;

function sample(turn: TurnInfo, tempo?: number, seed = 1): number[] {
  const rng = mulberry(seed);
  return Array.from({ length: N }, () => thinkTime(turn, rng, tempo));
}

const quantile = (values: number[], q: number): number => [...values].sort((a, b) => a - b)[Math.floor(q * (values.length - 1))] as number;
const median = (values: number[]): number => quantile(values, 0.5);
const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const share = (values: number[], test: (v: number) => boolean): number => values.filter(test).length / values.length;

describe("thinkTime", () => {
  it("stays in bounds, in whole milliseconds", () => {
    expect(THINK_TIME_MIN_MS).toBe(600);
    expect(THINK_TIME_MAX_MS).toBe(12_000);
    for (const turn of [easyFold, freeCheck, closeCall, closeBigRiver, worst]) {
      for (const tempo of [0.8, 1, 1.25]) {
        for (const v of sample(turn, tempo)) {
          expect(Number.isInteger(v) && v >= THINK_TIME_MIN_MS && v <= THINK_TIME_MAX_MS).toBe(true);
        }
      }
    }
  });

  it("is slower for close calls, and slower still for a close big river decision", () => {
    const fold = median(sample(easyFold));
    const call = median(sample(closeCall));
    const river = median(sample(closeBigRiver));
    const p90 = [easyFold, closeCall, closeBigRiver].map((t) => quantile(sample(t), 0.9));
    console.log("medians", fold, call, river, "p90", ...p90);
    expect(fold).toBeGreaterThanOrEqual(1_200);
    expect(fold).toBeLessThanOrEqual(1_800);
    expect(median(sample(freeCheck))).toBeLessThanOrEqual(1_900);
    expect(call).toBeGreaterThan(fold * 1.5);
    expect(river).toBeGreaterThan(call * 1.3);
  });

  it("raises a bit slower than it calls", () => {
    expect(median(sample({ ...closeCall, action: 3 }))).toBeGreaterThan(median(sample(closeCall)) * 1.05);
  });

  it("is slower on later streets, for more chips at risk and for a bigger pot", () => {
    const base = median(sample(closeCall));
    expect(median(sample({ ...closeCall, street: 3 }))).toBeGreaterThan(base);
    expect(median(sample({ ...closeCall, atRisk: 0.9 }))).toBeGreaterThan(base);
    expect(median(sample({ ...closeCall, potShare: 0.9 }))).toBeGreaterThan(base);
  });

  it("is skewed to the right", () => {
    for (const turn of [easyFold, closeCall, closeBigRiver]) {
      const values = sample(turn);
      expect(mean(values)).toBeGreaterThan(median(values) * 1.02);
    }
  });

  it("pauses long now and then, more often when close and big", () => {
    const long = (turn: TurnInfo) => {
      const values = sample(turn);
      const limit = median(values) * 2.5;
      return share(values, (v) => v > limit);
    };
    const easy = long(easyFold);
    expect(easy).toBeGreaterThan(0.01);
    expect(easy).toBeLessThan(0.08);
    expect(share(sample(closeBigRiver), (v) => v > 9_000)).toBeGreaterThan(share(sample(closeCall), (v) => v > 9_000) + 0.02);
    expect(share(sample(easyFold), (v) => v > 9_000)).toBeLessThan(0.01);
  });

  it("takes many distinct values", () => {
    expect(new Set(sample(easyFold)).size).toBeGreaterThan(1_500);
    expect(new Set(sample(closeBigRiver)).size).toBeGreaterThan(5_000);
  });

  it("does not pile up on any one value near the cap or the floor", () => {
    for (const turn of [easyFold, closeBigRiver, worst]) {
      for (const tempo of [0.8, 1, 1.25]) {
        const counts = new Map<number, number>();
        for (const v of sample(turn, tempo)) counts.set(v, (counts.get(v) ?? 0) + 1);
        expect(Math.max(...counts.values()) / N).toBeLessThan(0.01);
      }
    }
  });

  it("is determined by the rng sequence", () => {
    expect(sample(closeCall, 1, 7).slice(0, 200)).toEqual(sample(closeCall, 1, 7).slice(0, 200));
    expect(sample(closeCall, 1, 7).slice(0, 200)).not.toEqual(sample(closeCall, 1, 8).slice(0, 200));
  });

  it("scales with tempo, 1 being the default", () => {
    expect(sample(closeCall)).toEqual(sample(closeCall, 1));
    const base = median(sample(closeCall, 1));
    expect(median(sample(closeCall, 1.25)) / base).toBeCloseTo(1.25, 1);
    expect(median(sample(closeCall, 0.8)) / base).toBeCloseTo(0.8, 1);
  });

  it("gives a finite, bounded time at the ends of the rng and for inputs out of range", () => {
    const ends = [0, 1e-300, 0.5, 1 - 2 ** -53, 1];
    const wild = { action: 3, street: 3, closeness: 9, atRisk: -4, potShare: Number.NaN } as TurnInfo;
    const huge: TurnInfo = { ...worst, closeness: Infinity, atRisk: Infinity, potShare: -Infinity };
    for (const turn of [easyFold, worst, wild, huge]) {
      for (const tempo of [undefined, 0, -1, 100, Number.NaN]) {
        for (const a of ends) {
          for (const b of ends) {
            const queue = [a, b];
            let i = 0;
            const v = thinkTime(turn, () => queue[i++ % 2] as number, tempo);
            expect(v).toBeGreaterThanOrEqual(THINK_TIME_MIN_MS);
            expect(v).toBeLessThanOrEqual(THINK_TIME_MAX_MS);
          }
        }
      }
    }
  });

  it("clamps out-of-range inputs to the range", () => {
    const over: TurnInfo = { ...closeCall, closeness: 5, atRisk: 3, potShare: 2 };
    const full: TurnInfo = { ...closeCall, closeness: 1, atRisk: 1, potShare: 1 };
    expect(sample(over)).toEqual(sample(full));
  });
});
