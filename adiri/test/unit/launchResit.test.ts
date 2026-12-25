import { describe, expect, it } from "vitest";
import { rebuySeat } from "../../src/table/browser/resit.js";
import { MAX_BUY_IN_WEI, MIN_BUY_IN_WEI, REBUY_WEI } from "../../src/table/config.js";

const small = { minBuyIn: 200_000_000_000_000n, maxBuyIn: 1_000_000_000_000_000n };

describe("sitting a player down again", () => {
  it("never asks for more than the table's largest buy-in", () => {
    expect(rebuySeat(small, REBUY_WEI, REBUY_WEI * 2n)).toBe(small.maxBuyIn);
  });

  it("takes what the lobby holds when that is less", () => {
    expect(rebuySeat(small, REBUY_WEI, small.minBuyIn)).toBe(small.minBuyIn);
  });

  it("leaves the amount of a table run as it was", () => {
    expect(rebuySeat({ minBuyIn: MIN_BUY_IN_WEI, maxBuyIn: MAX_BUY_IN_WEI }, REBUY_WEI, MAX_BUY_IN_WEI * 2n)).toBe(REBUY_WEI);
  });
});
