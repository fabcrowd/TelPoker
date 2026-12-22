import { describe, expect, it } from "vitest";
import { isAllIn, isOpenBet, raisePotPercent } from "./betMath";
import { presetAmount } from "./sizing";

const T = 10n ** 18n;
const tel = (n: number): bigint => (BigInt(Math.round(n * 1000)) * T) / 1000n;

interface Row {
  name: string;
  pot: number;
  betToMatch: number;
  myStreetBet: number;
  min: number;
  max: number;
  /** Raise-to of the Pot preset, and the share the button then shows. */
  potTo: number;
  potShare: number;
}

const ROWS: Row[] = [
  { name: "an unopened pot: the bet is the pot", pot: 10, betToMatch: 0, myStreetBet: 0, min: 2, max: 100, potTo: 10, potShare: 100 },
  { name: "facing a bet: match it, then add the pot after the call", pot: 1850, betToMatch: 400, myStreetBet: 0, min: 800, max: 9700, potTo: 2650, potShare: 100 },
  { name: "facing a raise with chips already in", pot: 18, betToMatch: 12, myStreetBet: 4, min: 20, max: 200, potTo: 38, potShare: 100 },
  { name: "a short stack: all it has", pot: 1850, betToMatch: 400, myStreetBet: 0, min: 800, max: 1300, potTo: 1300, potShare: 40 },
  { name: "a minimum raise larger than the preset", pot: 3, betToMatch: 2, myStreetBet: 0, min: 9, max: 100, potTo: 9, potShare: 140 },
];

describe("raise as a share of the pot", () => {
  it("reads 50% for a raise to 1,525 over a bet of 400 into 1,850", () => {
    expect(raisePotPercent(tel(1525), { pot: tel(1850), betToMatch: tel(400), myStreetBet: 0n })).toBe(50);
  });

  it.each(ROWS)("$name", (r) => {
    const ctx = { pot: tel(r.pot), betToMatch: tel(r.betToMatch), myStreetBet: tel(r.myStreetBet), min: tel(r.min), max: tel(r.max) };
    const to = presetAmount("pot", ctx);
    expect(to).toBe(tel(r.potTo));
    expect(raisePotPercent(to, ctx)).toBe(r.potShare);
  });

  it("shows the preset's own number when the pot does not divide evenly", () => {
    const ctx = { pot: 1001n, betToMatch: 0n, myStreetBet: 0n, min: 1n, max: 10_000n };
    expect(raisePotPercent(presetAmount("p33", ctx), ctx)).toBe(33);
  });

  it("has no share for an amount under the bet to match, or without a pot", () => {
    expect(raisePotPercent(tel(1), { pot: tel(5), betToMatch: tel(2), myStreetBet: 0n })).toBeNull();
    expect(raisePotPercent(tel(1), { pot: 0n, betToMatch: 0n, myStreetBet: 0n })).toBeNull();
  });
});

describe("bet or raise, and all-in", () => {
  it("is a bet only when no bet is open on the street", () => {
    expect(isOpenBet(0n)).toBe(false);
    expect(isOpenBet(1n)).toBe(true);
  });
  it("is all-in at the legal maximum only", () => {
    expect(isAllIn(tel(50), tel(50))).toBe(true);
    expect(isAllIn(tel(50) - 1n, tel(50))).toBe(false);
  });
});
