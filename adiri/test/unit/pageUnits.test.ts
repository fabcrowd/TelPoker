// What the browser tooling types into and reads from the pages is in the Adiri display unit, and stays exact in wei.
import { describe, expect, it } from "vitest";
import { parseRaiseHint } from "../../src/table/browser/act.js";
import { pageText, typedAmount } from "../../src/table/browser/display.js";
import { amountOfText } from "../../src/table/browser/snapshot.js";

const CHIP = 10n ** 11n;

describe("amounts the browser run types and reads", () => {
  it("types every wei of an amount in chips", () => {
    expect(typedAmount(1n)).toBe("0.00000000001");
    expect(typedAmount(5_000_000_000_000_000n)).toBe("50000");
    expect(typedAmount(200_000_000_000_001n)).toBe("2000.00000000001");
  });

  it("expects a balance as the page writes it, without separators", () => {
    expect(pageText(1_234n * CHIP + CHIP / 2n)).toBe("1234.5");
    expect(amountOfText("1,234.5 chips")).toBe("1234.5");
  });

  it("reads the raise box's bounds in chips", () => {
    expect(parseRaiseHint("100 to 10,000")).toEqual({ min: 100n * CHIP, max: 10_000n * CHIP });
    expect(parseRaiseHint("0.5 to 1,000,000")).toEqual({ min: CHIP / 2n, max: 1_000_000n * CHIP });
    expect(parseRaiseHint("x to 5")).toBeNull();
    expect(parseRaiseHint(null)).toBeNull();
  });
});
