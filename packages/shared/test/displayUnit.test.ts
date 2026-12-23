import { describe, expect, it } from "vitest";
import { ADIRI_DISPLAY_UNIT, displayUnitFor, MAINNET_DISPLAY_UNIT } from "../src/presets.js";
import { exactUnitText, formatUnitAmount, parseUnitAmount } from "../src/units/displayUnit.js";
import { formatTel } from "../src/units/formatTel.js";

const TEL = 10n ** 18n;
const CHIP = 10n ** 11n;
const chips = (wei: bigint): string => formatUnitAmount(wei, ADIRI_DISPLAY_UNIT);
const wei = (text: string, unit = ADIRI_DISPLAY_UNIT): bigint | string => {
  const parsed = parseUnitAmount(text, unit);
  return parsed.ok ? parsed.wei : parsed.reason;
};

/** A fixed sequence of spread-out values, so a failure repeats. */
function* values(count: number, below: bigint): Generator<bigint> {
  let x = 0x9e3779b97f4a7c15n;
  for (let i = 0; i < count; i++) {
    x = (x * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
    yield x % below;
  }
}

describe("display units", () => {
  it("are chips on Adiri and TEL on mainnet and on an unknown chain", () => {
    expect(ADIRI_DISPLAY_UNIT).toEqual({ name: "chip", namePlural: "chips", weiPerUnit: CHIP });
    expect(MAINNET_DISPLAY_UNIT).toEqual({ name: "TEL", namePlural: "TEL", weiPerUnit: TEL });
    expect(displayUnitFor(2017)).toBe(ADIRI_DISPLAY_UNIT);
    expect(displayUnitFor(731)).toBe(MAINNET_DISPLAY_UNIT);
    expect(displayUnitFor(31337)).toBe(MAINNET_DISPLAY_UNIT);
    expect(displayUnitFor(null)).toBe(MAINNET_DISPLAY_UNIT);
  });
});

describe("formatUnitAmount in chips", () => {
  it.each<[bigint, string]>([
    [TEL, "10,000,000"],
    [5_000_000_000_000_000n, "50,000"],
    [5_000_000_000_000n, "50"],
    [10_000_000_000_000n, "100"],
    [200_000_000_000_000n, "2,000"],
    [1_000_000_000_000_000n, "10,000"],
    [100_000_000_000n, "1"],
    [500_000_000_000_000n, "5,000"],
    [20_000_000_000_000_000n, "200,000"],
    [100_000_000_000_000_000n, "1,000,000"],
    [0n, "0"],
    [1n, "0"],
    [(3n * CHIP) / 2n, "1.5"],
    [CHIP / 4n, "0.25"],
    [1234n * TEL, "12,340,000,000"],
    [2n ** 96n, "792,281,625,142,643,375.93"],
  ])("writes %s wei as %s", (amount, text) => {
    expect(chips(amount)).toBe(text);
  });

  it("truncates toward zero and never rounds up, on both sides of zero", () => {
    expect(chips(CHIP - 1n)).toBe("0.99");
    expect(chips(2n * CHIP - 1n)).toBe("1.99");
    expect(chips(-(2n * CHIP - 1n))).toBe("-1.99");
    expect(chips(-1n)).toBe("0");
  });
});

describe("formatUnitAmount, exact", () => {
  const exact = (amount: bigint, unit = ADIRI_DISPLAY_UNIT): string => formatUnitAmount(amount, unit, { exact: true });

  it("keeps every decimal the amount needs, with separators", () => {
    expect(exact((100_005n * CHIP) / 1_000n)).toBe("100.005");
    expect(exact(1_234n * CHIP + 1n)).toBe("1,234.00000000001");
    expect(exact(2_000n * CHIP)).toBe("2,000");
    expect(exact(-1n)).toBe("-0.00000000001");
    expect(exact(TEL + 1n, MAINNET_DISPLAY_UNIT)).toBe("1.000000000000000001");
    expect(exact(1234n * TEL, MAINNET_DISPLAY_UNIT)).toBe("1,234.00");
  });

  it("reads back to the same wei", () => {
    for (const amount of values(2_000, 10n ** 19n)) {
      for (const unit of [ADIRI_DISPLAY_UNIT, MAINNET_DISPLAY_UNIT]) expect(wei(exact(amount, unit), unit)).toBe(amount);
    }
  });
});

describe("formatUnitAmount in TEL", () => {
  it("is formatTel, for every case the TEL tests pin", () => {
    for (const amount of [0n, 1n, TEL, 1234n * TEL + 567n * 10n ** 15n, -(1234n * TEL + 569n * 10n ** 15n), -1n, 2n ** 60n, 2n ** 60n * 1_000_000n]) {
      expect(formatUnitAmount(amount, MAINNET_DISPLAY_UNIT)).toBe(formatTel(amount));
    }
  });
});

describe("parseUnitAmount", () => {
  it("reads chips exactly, with or without separators", () => {
    expect(wei("50,000")).toBe(5_000_000_000_000_000n);
    expect(wei("50000")).toBe(5_000_000_000_000_000n);
    expect(wei(" 2,000 ")).toBe(200_000_000_000_000n);
    expect(wei("0.00000000001")).toBe(1n);
    expect(wei(".5")).toBe(CHIP / 2n);
    expect(wei("1.500000000000000000")).toBe((3n * CHIP) / 2n);
    expect(wei("0.000000000000000001", MAINNET_DISPLAY_UNIT)).toBe(1n);
    expect(wei("1,000,000,000,000,000,000,000")).toBe(10n ** 21n * CHIP);
  });

  it("refuses what it cannot hold", () => {
    expect(wei("0.000000000001")).toBe("too-many-decimals");
    expect(wei("-1")).toBe("negative");
    expect(wei("")).toBe("empty");
    for (const junk of ["1e3", "1,00", ",100", "100,", "1,0000", "1.2.3", "0x10", "+1", ".", "1 000", "abc"]) {
      expect(wei(junk), junk).toBe("invalid");
    }
  });

  it("round-trips whole chips and amounts with two decimals of a chip", () => {
    for (const hundredths of values(2_000, 10n ** 16n)) {
      const amount = (hundredths * CHIP) / 100n;
      expect(wei(chips(amount))).toBe(amount);
      const whole = amount - (amount % CHIP);
      expect(wei(chips(whole))).toBe(whole);
    }
  });

  it("round-trips the exact input text of any amount", () => {
    for (const amount of values(2_000, 10n ** 19n)) {
      for (const unit of [ADIRI_DISPLAY_UNIT, MAINNET_DISPLAY_UNIT]) expect(wei(exactUnitText(amount, unit), unit)).toBe(amount);
    }
  });
});

describe("exactUnitText", () => {
  it("keeps every wei and drops zeros nobody needs", () => {
    expect(exactUnitText(1n, ADIRI_DISPLAY_UNIT)).toBe("0.00000000001");
    expect(exactUnitText(200_000_000_000_000n, ADIRI_DISPLAY_UNIT)).toBe("2000");
    expect(exactUnitText(TEL / 1000n, MAINNET_DISPLAY_UNIT)).toBe("0.001");
  });
});
