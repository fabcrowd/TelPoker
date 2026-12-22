import { describe, expect, it } from "vitest";
import { parseTel } from "./parseTel";

const ONE = 10n ** 18n;

describe("parseTel", () => {
  it("parses whole and fractional amounts exactly", () => {
    expect(parseTel("1")).toEqual({ ok: true, wei: ONE });
    expect(parseTel("12.5")).toEqual({ ok: true, wei: 12n * ONE + ONE / 2n });
    expect(parseTel(".5")).toEqual({ ok: true, wei: ONE / 2n });
    expect(parseTel("1.")).toEqual({ ok: true, wei: ONE });
    expect(parseTel(" 0.000000000000000001 ")).toEqual({ ok: true, wei: 1n });
  });

  it("keeps amounts above 2^53 wei exact", () => {
    expect(parseTel("123456789.123456789123456789")).toEqual({ ok: true, wei: 123456789123456789123456789n });
  });

  it("never rounds: a nonzero digit past 18 decimals is refused, trailing zeros are fine", () => {
    expect(parseTel("1.0000000000000000019")).toEqual({ ok: false, reason: "too-many-decimals" });
    expect(parseTel("1.5000000000000000000000")).toEqual({ ok: true, wei: ONE + ONE / 2n });
  });

  it("refuses negatives, empty input and junk", () => {
    expect(parseTel("-1")).toEqual({ ok: false, reason: "negative" });
    expect(parseTel("-0")).toEqual({ ok: false, reason: "negative" });
    expect(parseTel("")).toEqual({ ok: false, reason: "empty" });
    expect(parseTel("   ")).toEqual({ ok: false, reason: "empty" });
    expect(parseTel(".")).toEqual({ ok: false, reason: "invalid" });
    expect(parseTel("1e3")).toEqual({ ok: false, reason: "invalid" });
    expect(parseTel("1,5")).toEqual({ ok: false, reason: "invalid" });
    expect(parseTel("1.2.3")).toEqual({ ok: false, reason: "invalid" });
  });
});
