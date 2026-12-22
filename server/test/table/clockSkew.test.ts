import { describe, expect, it } from "vitest";
import { ClockSkew, SKEW_CAP_MS, SKEW_WINDOW_MS } from "../../src/table/timeGate";

describe("ClockSkew", () => {
  it("is 0 until a block has been seen", () => {
    expect(new ClockSkew().ms(1_000_000)).toBe(0);
  });

  it("keeps the largest server-ahead value in the window", () => {
    const skew = new ClockSkew();
    skew.observe(1_000, 1_000_000 + 3_000); // 3 s ahead
    skew.observe(1_010, 1_010_000 + 8_000); // 8 s ahead
    skew.observe(1_020, 1_020_000 + 1_000); // 1 s ahead
    expect(skew.ms(1_021_000)).toBe(8_000);
  });

  it("never goes below 0 when the chain is ahead", () => {
    const skew = new ClockSkew();
    skew.observe(1_000, 1_000_000 - 5_000);
    expect(skew.ms(1_000_000)).toBe(0);
  });

  it("gives the smallest sample as the offset for showing a deadline, negative when the chain is ahead", () => {
    const skew = new ClockSkew();
    expect(skew.offsetMs(1_000_000)).toBe(0);
    skew.observe(1_000, 1_000_000 + 3_000);
    skew.observe(1_010, 1_010_000 + 8_000);
    expect(skew.offsetMs(1_021_000)).toBe(3_000);
    skew.observe(1_020, 1_020_000 - 2_000);
    expect(skew.offsetMs(1_021_000)).toBe(-2_000);
  });

  it("forgets samples older than the window", () => {
    const skew = new ClockSkew();
    skew.observe(1_000, 1_000_000 + 9_000);
    expect(skew.ms(1_009_000 + SKEW_WINDOW_MS + 1)).toBe(0);
  });

  it("caps at 30 s and warns once", () => {
    const warnings: string[] = [];
    const skew = new ClockSkew((m) => warnings.push(m));
    skew.observe(1_000, 1_000_000 + 90_000);
    skew.observe(1_001, 1_001_000 + 95_000);
    expect(skew.ms(1_002_000)).toBe(SKEW_CAP_MS);
    expect(warnings).toHaveLength(1);
  });
});
