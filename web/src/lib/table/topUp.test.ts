import type { PublicTableState } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { tableState } from "./fixtures";
import { myClaimHold } from "./seatClaim";
import { bustHeldForOthers, clampBuyIn, clockText, heldForOthers, holdEndMs, myHold } from "./topUp";

const hold = { seat: 2, username: "carol", untilMs: 60_000 };
const held = (over: Partial<PublicTableState> = {}): PublicTableState => tableState({ holds: [hold], ...over });

describe("myHold", () => {
  it("is the hold in my name while it lasts and I neither sit nor have a buy-in on its way", () => {
    expect(myHold(held(), "carol")).toEqual(hold);
    expect(myHold(held(), "dan")).toBeNull();
    expect(myHold(held(), null)).toBeNull();
    expect(myHold(tableState(), "carol")).toBeNull();
    expect(myHold(held({ pending: [{ kind: "buyIn", username: "carol", seat: 2 }] as never }), "carol")).toBeNull();
    expect(myHold(held({ holds: [{ ...hold, username: "alice" }] }), "alice")).toBeNull();
  });
});

describe("a device clock that runs fast", () => {
  const NOW = 1_700_000_000_000;
  const listed = { ...hold, untilMs: NOW + 60_000 };

  it("does not end a hold the server still lists", () => {
    expect(myHold(held({ holds: [listed] }), "carol")).toEqual(listed);
    expect(myClaimHold(held({ holds: [{ ...listed, claim: true }] }), "carol")).toEqual({ ...listed, claim: true });
  });
});

describe("holdEndMs", () => {
  it("gives a hold 60 s from the first sight when a slow device clock puts its time much later", () => {
    const seen = 1_700_000_000_000;
    expect(holdEndMs(seen + 5 * 60_000, seen)).toBe(seen + 60_000);
  });
});

describe("myHold and a claimed seat", () => {
  it("is not a hold that came from taking a bot's seat: nobody ran out of chips", () => {
    expect(myHold(held({ holds: [{ ...hold, claim: true }] }), "carol")).toBeNull();
    expect(heldForOthers(held({ holds: [{ ...hold, claim: true }] }), "dan")).toEqual([2]);
  });
});

describe("heldForOthers", () => {
  it("lists the seats held for somebody else, and none without holds", () => {
    expect(heldForOthers(held(), "dan")).toEqual([2]);
    expect(heldForOthers(held(), "carol")).toEqual([]);
    expect(heldForOthers(tableState(), "dan")).toEqual([]);
    expect(bustHeldForOthers(held(), "dan")).toEqual([{ seat: 2, username: "carol" }]);
    expect(bustHeldForOthers(held({ holds: [{ ...hold, claim: true }] }), "dan")).toEqual([]);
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
