import { describe, expect, it } from "vitest";
import { formatNet, formatSignedDecimal, formatWinnings } from "./format";

const TEL = 10n ** 18n;

describe("formatWinnings", () => {
  it("signs whole amounts and keeps two decimals from 1 TEL up", () => {
    expect(formatWinnings((48_200n * TEL).toString())).toBe("+48,200.00");
    expect(formatWinnings((-1_500n * TEL).toString())).toBe("−1,500.00");
    expect(formatWinnings("0")).toBe("0.00");
  });

  it("keeps the digits of an amount below 1 TEL, so a small-stakes win never reads as zero", () => {
    expect(formatWinnings("2850000000000000")).toBe("+0.00285");
    expect(formatWinnings("-150000000000000")).toBe("−0.00015");
    expect(formatWinnings("500000000000000000")).toBe("+0.50");
  });
});

describe("formatNet", () => {
  it("never shows a real win or loss at small stakes as 0.00 TEL", () => {
    expect(formatNet("4450000000000000")).toBe("+0.00445 TEL");
    expect(formatNet("-3600000000000000")).toBe("−0.0036 TEL");
  });

  it("keeps two decimals from 1 TEL up, and no sign for zero", () => {
    expect(formatNet((1_500n * TEL).toString())).toBe("+1,500.00 TEL");
    expect(formatNet((-2n * TEL).toString())).toBe("−2.00 TEL");
    expect(formatNet("0")).toBe("0.00 TEL");
  });
});

describe("formatSignedDecimal", () => {
  it("uses the same minus sign as the winnings, and a dash for null", () => {
    expect(formatSignedDecimal(-5.3)).toBe("−5.30");
    expect(formatSignedDecimal(14.1)).toBe("14.10");
    expect(formatSignedDecimal(null)).toBe("–");
  });
});
