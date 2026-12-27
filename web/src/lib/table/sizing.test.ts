import { describe, expect, it } from "vitest";
import { amountToSlider, presetAmount, presetsFor, sliderScale, sliderToAmount } from "./sizing";

const T = 10n ** 18n;
const ctx = { myStreetBet: 0n, betToMatch: 2n * T, pot: 3n * T, min: 4n * T, max: 100n * T };

describe("raise presets", () => {
  it("uses multiples before the flop and pot shares after", () => {
    expect(presetsFor(0)).toEqual(["x2.2", "x2.5", "x3", "x4", "pot", "allin"]);
    expect(presetsFor(2)).toEqual(["p25", "p33", "p50", "p75", "pot", "allin"]);
    // An upright phone has four.
    expect(presetsFor(0, true)).toEqual(["x2.5", "x3", "pot", "allin"]);
    expect(presetsFor(2, true)).toEqual(["p25", "p50", "pot", "allin"]);
  });

  it("multiplies the bet to match and clamps to the legal range", () => {
    expect(presetAmount("x3", ctx)).toBe(6n * T);
    expect(presetAmount("x2.2", ctx)).toBe(4n * T + T / 2n - T / 10n); // 4.4, above the minimum of 4
    expect(presetAmount("x2.2", { ...ctx, min: 5n * T })).toBe(5n * T);
    expect(presetAmount("x4", { ...ctx, max: 7n * T })).toBe(7n * T);
  });

  it("sizes a pot raise as the bet plus the pot after calling", () => {
    // bet to match 2, nothing in yet: call 2, pot becomes 5, so the raise-to is 2 + 5 = 7.
    expect(presetAmount("pot", ctx)).toBe(7n * T);
    expect(presetAmount("p50", { ...ctx, betToMatch: 0n, pot: 10n * T, min: T })).toBe(5n * T);
  });

  it("goes all in at the maximum", () => {
    expect(presetAmount("allin", ctx)).toBe(100n * T);
  });
});

describe("slider", () => {
  it("steps in small blinds and always reaches the maximum", () => {
    const scale = sliderScale(4n * T, 10n * T, 2n * T);
    expect(scale.steps).toBe(3);
    expect(sliderToAmount(0, 4n * T, 10n * T, scale)).toBe(4n * T);
    expect(sliderToAmount(1, 4n * T, 10n * T, scale)).toBe(6n * T);
    expect(sliderToAmount(3, 4n * T, 10n * T, scale)).toBe(10n * T);
    expect(amountToSlider(8n * T, 4n * T, scale)).toBe(2);
  });

  it("has no stops when the range is a single amount", () => {
    expect(sliderScale(5n * T, 5n * T, T).steps).toBe(0);
  });

  it("stays under 10,000 stops for a huge range", () => {
    expect(sliderScale(0n, 10n ** 30n, 1n).steps).toBeLessThanOrEqual(10_001);
  });
});
