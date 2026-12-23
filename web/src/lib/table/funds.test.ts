import { afterEach, describe, expect, it } from "vitest";
import { GAS_MARGIN_WEI } from "../onboarding/steps";
import { setDisplayChain } from "../unit";
import { missingFor, reach, spendable, suggestedDeposit } from "./funds";

const TEL = 10n ** 18n;
const CHIP = 10n ** 11n;
const MAX = TEL / 10n;
afterEach(() => setDisplayChain(null));

describe("funds", () => {
  it("keeps gas aside and never goes below zero", () => {
    expect(spendable(TEL)).toBe(TEL - GAS_MARGIN_WEI);
    expect(spendable(GAS_MARGIN_WEI)).toBe(0n);
    expect(spendable(0n)).toBe(0n);
    expect(reach({ lobby: 7n, wallet: 0n })).toBe(7n);
  });

  it("suggests twice the largest buy-in, but no more than the wallet can send", () => {
    expect(suggestedDeposit(MAX, null)).toBe(2n * MAX);
    expect(suggestedDeposit(MAX, TEL)).toBe(2n * MAX);
    expect(suggestedDeposit(MAX, MAX)).toBe(MAX - GAS_MARGIN_WEI);
    expect(suggestedDeposit(MAX, 5n)).toBe(0n);
  });

  it("suggests whole chips where the page shows chips", () => {
    setDisplayChain(2017);
    expect(suggestedDeposit(MAX, GAS_MARGIN_WEI + 3n * CHIP + 5n)).toBe(3n * CHIP);
  });

  it("says how much is missing for a table, and nothing while a balance is unknown", () => {
    expect(missingFor(MAX, { lobby: MAX, wallet: 0n })).toBe(0n);
    expect(missingFor(MAX, { lobby: 1n, wallet: 0n })).toBe(MAX - 1n);
    expect(missingFor(MAX, { lobby: 0n, wallet: MAX })).toBe(GAS_MARGIN_WEI);
    expect(missingFor(MAX, { lobby: null, wallet: 0n })).toBeNull();
    expect(missingFor(MAX, { lobby: 0n, wallet: null })).toBeNull();
  });
});
