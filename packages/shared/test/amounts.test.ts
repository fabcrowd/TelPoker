import { describe, expect, it } from "vitest";
import { addressToBytes32, DUST_FACTOR, toBridgeable } from "../src/bridge/amounts.js";

describe("toBridgeable", () => {
  it("truncates and reports dust", () => {
    expect(toBridgeable(5_000_000_000_001n)).toEqual({ sendAmount: 5_000_000_000_000n, dust: 1n });
  });
  it("keeps exact multiples", () => {
    expect(toBridgeable(3n * DUST_FACTOR)).toEqual({ sendAmount: 3n * DUST_FACTOR, dust: 0n });
  });
  it("handles zero", () => {
    expect(toBridgeable(0n)).toEqual({ sendAmount: 0n, dust: 0n });
  });
  it("sends nothing below one unit", () => {
    expect(toBridgeable(DUST_FACTOR - 1n)).toEqual({ sendAmount: 0n, dust: DUST_FACTOR - 1n });
  });
});

describe("addressToBytes32", () => {
  it("left-pads to 32 bytes", () => {
    expect(addressToBytes32("0x7777777777777777777777777777777777777777")).toBe(
      "0x0000000000000000000000007777777777777777777777777777777777777777",
    );
  });
});
