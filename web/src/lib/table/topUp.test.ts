import type { PublicTableState } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { tableState } from "./fixtures";
import { clampBuyIn, clockText, heldForOthers, myHold } from "./topUp";

const hold = { seat: 2, username: "carol", untilMs: 60_000 };
const held = (over: Partial<PublicTableState> = {}): PublicTableState => tableState({ holds: [hold], ...over });

describe("myHold", () => {
  it("is the hold in my name while it lasts and I neither sit nor have a buy-in on its way", () => {
    expect(myHold(held(), "carol", 0)).toEqual(hold);
    expect(myHold(held(), "carol", 60_000)).toBeNull();
    expect(myHold(held(), "dan", 0)).toBeNull();
    expect(myHold(held(), null, 0)).toBeNull();
    expect(myHold(tableState(), "carol", 0)).toBeNull();
    expect(myHold(held({ pending: [{ kind: "buyIn", username: "carol", seat: 2 }] as never }), "carol", 0)).toBeNull();
    expect(myHold(held({ holds: [{ ...hold, username: "alice" }] }), "alice", 0)).toBeNull();
  });
});

describe("myHold and a claimed seat", () => {
  it("is not a hold that came from taking a bot's seat: nobody ran out of chips", () => {
    expect(myHold(held({ holds: [{ ...hold, claim: true }] }), "carol", 0)).toBeNull();
    expect(heldForOthers(held({ holds: [{ ...hold, claim: true }] }), "dan")).toEqual([2]);
  });
});

describe("heldForOthers", () => {
  it("lists the seats held for somebody else, and none without holds", () => {
    expect(heldForOthers(held(), "dan")).toEqual([2]);
    expect(heldForOthers(held(), "carol")).toEqual([]);
    expect(heldForOthers(tableState(), "dan")).toEqual([]);
  });
});

describe("clockText", () => {
  it("counts whole seconds up, never below zero", () => {
    expect([60_000, 59_001, 7_000, 1, 0, -5].map(clockText)).toEqual(["1:00", "1:00", "0:07", "0:01", "0:00", "0:00"]);
  });
});

describe("clampBuyIn", () => {
  const rules = tableState().rules;
  const min = BigInt(rules.minBuyIn);
  const max = BigInt(rules.maxBuyIn);
  it("keeps a stored amount inside the table's range and falls back to the smallest", () => {
    expect(clampBuyIn("50000000000000000000", rules)).toBe(50_000_000_000_000_000_000n);
    for (const bad of [null, "", "1.5", "-4", "abc", "1"]) expect(clampBuyIn(bad, rules)).toBe(min);
    expect(clampBuyIn((max + 1n).toString(), rules)).toBe(max);
  });
});
