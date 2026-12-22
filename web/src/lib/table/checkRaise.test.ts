import { describe, expect, it } from "vitest";
import { checkRaise } from "./actionBar";

const text = (wei: bigint): string => wei.toString();
const base = { fold: true, raiseMin: (2n * 10n ** 18n).toString(), raiseMax: (9n * 10n ** 18n).toString() };
const bet = { ...base, check: true, call: null };
const raise = { ...base, check: false, call: "1" };

describe("the words of a refused amount", () => {
  it("say bet when there is nothing to raise, and raise otherwise", () => {
    expect(checkRaise("1", bet, text)).toEqual({ ok: false, message: "The smallest bet is 2000000000000000000 TEL." });
    expect(checkRaise("10", bet, text)).toEqual({ ok: false, message: "The largest bet is 9000000000000000000 TEL." });
    expect(checkRaise("1", raise, text)).toEqual({ ok: false, message: "The smallest raise is to 2000000000000000000 TEL." });
    expect(checkRaise("10", raise, text)).toEqual({ ok: false, message: "The largest raise is to 9000000000000000000 TEL." });
  });

  it("follow the caller when it says which one it is: the big blind may check and still raises", () => {
    expect(checkRaise("1", bet, text, false)).toMatchObject({ message: "The smallest raise is to 2000000000000000000 TEL." });
  });
});
