import { parseEther } from "viem";
import { describe, expect, it } from "vitest";
import { amountText, balanceText, bbText, telText, toDecimal } from "./amounts";

describe("telText", () => {
  it("shows every nonzero digit, so a 0.003 pot at 5% rake adds up", () => {
    const payout = parseEther("0.00285");
    const rake = parseEther("0.00015");
    expect(telText(payout)).toBe("0.00285");
    expect(telText(rake)).toBe("0.00015");
    expect(parseEther(telText(payout)) + parseEther(telText(rake))).toBe(parseEther("0.003"));
  });

  it("keeps two decimals, drops extra trailing zeros and groups thousands", () => {
    expect(telText(0n)).toBe("0.00");
    expect(telText(parseEther("3"))).toBe("3.00");
    expect(telText(parseEther("1234.5"))).toBe("1,234.50");
    expect(telText(parseEther("0.1230"))).toBe("0.123");
  });

  it("reads wei strings from the table state and one wei exactly", () => {
    expect(telText("2000000000000000000")).toBe("2.00");
    expect(telText(1n)).toBe("0.000000000000000001");
  });
});

describe("balanceText and toDecimal", () => {
  it("keeps four decimals for the cashier balances the browser run compares", () => {
    expect(balanceText(parseEther("5"))).toBe("5.0000");
    expect(balanceText(parseEther("12.3456789"))).toBe("12.3456");
  });

  it("gives the exact editable decimal", () => {
    expect(toDecimal(parseEther("0.003"))).toBe("0.003");
    expect(toDecimal(parseEther("40"))).toBe("40");
  });
});

describe("amounts in big blinds", () => {
  const bb = parseEther("2");

  it("shows at most one decimal and drops a trailing .0", () => {
    expect(bbText(parseEther("25"), bb)).toBe("12.5 BB");
    expect(bbText(parseEther("1"), bb)).toBe("0.5 BB");
    expect(bbText(parseEther("200"), bb)).toBe("100 BB");
    expect(bbText(parseEther("2469"), bb)).toBe("1,234.5 BB");
    expect(bbText(0n, bb)).toBe("0 BB");
  });

  it("rounds to the nearest tenth, a half down, exactly to the wei", () => {
    expect(bbText(parseEther("2.1"), bb)).toBe("1 BB");
    expect(bbText(parseEther("2.1") + 1n, bb)).toBe("1.1 BB");
    expect(bbText(parseEther("2.1") - 1n, bb)).toBe("1 BB");
    expect(bbText(parseEther("3.99"), bb)).toBe("2 BB");
    expect(bbText(1n, 3n)).toBe("0.3 BB");
  });

  it("follows the setting and always carries the exact TEL value as the title", () => {
    const wei = parseEther("25.0001");
    expect(amountText(wei, { units: "tel", bigBlind: bb })).toEqual({ text: "25.0001", title: "25.0001 TEL" });
    expect(amountText(wei, { units: "bb", bigBlind: bb })).toEqual({ text: "12.5 BB", title: "25.0001 TEL" });
    expect(amountText(wei.toString(), { units: "bb", bigBlind: bb.toString() }).text).toBe("12.5 BB");
  });

  it("stays in TEL when the big blind is zero", () => {
    expect(amountText(parseEther("3"), { units: "bb", bigBlind: 0n }).text).toBe("3.00");
  });
});
