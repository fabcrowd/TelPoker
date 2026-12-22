import { describe, expect, it } from "vitest";
import { decide, mulberry, type Legal, type TurnCtx } from "../../src/table/browser/policy.js";

const facingBet: Legal = { fold: true, check: false, call: true, raise: true };
const free: Legal = { fold: true, check: true, call: false, raise: true };

const base: TurnCtx = {
  plan: "random", boardCount: 0, legal: facingBet, isShort: false, anyAllIn: false, raisedOver: false, timeoutDone: false, isLeaver: false, roll: 0.9,
};
const ctx = (over: Partial<TurnCtx>): TurnCtx => ({ ...base, ...over });

describe("the click policy", () => {
  it("folds before the flop when facing a bet, and checks when it is free", () => {
    expect(decide(ctx({ plan: "foldPreflop" }))).toEqual({ kind: "fold" });
    expect(decide(ctx({ plan: "foldPreflop", legal: free }))).toEqual({ kind: "check" });
  });

  it("showdown never folds", () => {
    expect(decide(ctx({ plan: "showdown" }))).toEqual({ kind: "call" });
    expect(decide(ctx({ plan: "showdown", legal: free }))).toEqual({ kind: "check" });
  });

  it("side pot: the short stack shoves, one other player raises over it once, the rest call", () => {
    expect(decide(ctx({ plan: "sidepot", isShort: true }))).toEqual({ kind: "raise", size: "allIn" });
    expect(decide(ctx({ plan: "sidepot", isShort: true, legal: { ...facingBet, raise: false } }))).toEqual({ kind: "call" });
    expect(decide(ctx({ plan: "sidepot", anyAllIn: true }))).toEqual({ kind: "raise", size: "min" });
    expect(decide(ctx({ plan: "sidepot", anyAllIn: true, raisedOver: true }))).toEqual({ kind: "call" });
    expect(decide(ctx({ plan: "sidepot", boardCount: 3, anyAllIn: true, legal: free }))).toEqual({ kind: "check" });
  });

  it("timeout plan idles once on a bet, then plays on", () => {
    expect(decide(ctx({ plan: "timeoutFold" }))).toEqual({ kind: "wait" });
    expect(decide(ctx({ plan: "timeoutFold", timeoutDone: true }))).toEqual({ kind: "call" });
  });

  it("leave plan folds a leaver whose turn comes", () => {
    expect(decide(ctx({ plan: "leave", isLeaver: true }))).toEqual({ kind: "fold" });
    expect(decide(ctx({ plan: "leave" }))).toEqual({ kind: "call" });
  });

  it("random plan uses the roll", () => {
    expect(decide(ctx({ roll: 0.05 }))).toEqual({ kind: "fold" });
    expect(decide(ctx({ roll: 0.2 }))).toEqual({ kind: "raise", size: "small" });
    expect(decide(ctx({ roll: 0.9 }))).toEqual({ kind: "call" });
  });

  it("the seeded generator repeats and stays in range", () => {
    const a = mulberry(7);
    const b = mulberry(7);
    for (let i = 0; i < 20; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
