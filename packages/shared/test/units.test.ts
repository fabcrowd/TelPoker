import { describe, expect, it } from "vitest";
import { formatTel, parseWeiString } from "../src/units/formatTel.js";

const TEL = 10n ** 18n;

describe("formatTel", () => {
  it("formats zero and 1 wei", () => {
    expect(formatTel(0n)).toBe("0.00");
    expect(formatTel(1n)).toBe("0.00");
  });
  it("formats whole TEL with separators", () => {
    expect(formatTel(TEL)).toBe("1.00");
    expect(formatTel(1234n * TEL + 567n * 10n ** 15n)).toBe("1,234.56");
  });
  it("handles negatives and truncates toward zero", () => {
    expect(formatTel(-(1234n * TEL + 569n * 10n ** 15n))).toBe("-1,234.56");
    expect(formatTel(-1n)).toBe("0.00");
  });
  it("handles values above 2^53", () => {
    expect(formatTel(2n ** 60n)).toBe("1.15");
    expect(formatTel(2n ** 60n * 1_000_000n)).toBe("1,152,921.50");
  });
  it("supports 0 and 4 fraction digits", () => {
    expect(formatTel(1234n * TEL + 5n * 10n ** 17n, 0)).toBe("1,234");
    expect(formatTel(TEL + 123456n * 10n ** 12n, 4)).toBe("1.1234");
  });
});

describe("parseWeiString", () => {
  it("accepts digits with optional minus", () => {
    expect(parseWeiString("-123")).toBe(-123n);
    expect(parseWeiString("0")).toBe(0n);
    expect(parseWeiString("1152921504606846976")).toBe(2n ** 60n);
  });
  it.each(["1.5", "1e3", "", " 1", "+1", "1 ", "-"])("rejects %j", (s) => {
    expect(() => parseWeiString(s)).toThrow();
  });
});
