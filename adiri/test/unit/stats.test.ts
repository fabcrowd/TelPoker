import { describe, expect, it } from "vitest";
import { blockIntervalStats, summarize } from "../../src/stats.js";

describe("summarize", () => {
  it("computes min, max, mean, median, p95 and standard deviation", () => {
    const s = summarize([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(s.count).toBe(8);
    expect(s.min).toBe(2);
    expect(s.max).toBe(9);
    expect(s.mean).toBe(5);
    expect(s.median).toBe(4.5);
    expect(s.stdDev).toBe(2);
    expect(s.p95).toBe(9);
  });

  it("handles a single value and rejects an empty list", () => {
    const s = summarize([3]);
    expect([s.min, s.max, s.mean, s.median, s.p95, s.stdDev]).toEqual([3, 3, 3, 3, 3, 0]);
    expect(() => summarize([])).toThrow();
  });

  it("uses nearest-rank p95 on unsorted input", () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(summarize(values).p95).toBe(95);
  });
});

describe("blockIntervalStats", () => {
  it("reports intervals, span and mean seconds per block", () => {
    const s = blockIntervalStats([100, 101, 103, 104, 106]);
    expect(s.intervals).toBe(4);
    expect(s.spanSeconds).toBe(6);
    expect(s.meanSecondsPerBlock).toBe(1.5);
    expect(s.differences.min).toBe(1);
    expect(s.differences.max).toBe(2);
    expect(s.resolutionSeconds).toBe(1);
  });

  it("needs at least two blocks", () => {
    expect(() => blockIntervalStats([100])).toThrow();
  });
});
