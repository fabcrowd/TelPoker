import type { HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { handSummary, resultLines, resultSeatOf, takenSince } from "./resultLines";

const row = (seat: number, username: string, payout: string) => ({ seat, username, bot: false, folded: false, hole: null, committed: "1", payout });
/** botty (seat 1) won the hand that alice (seat 0) lost. */
const result: HandResultView = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [row(0, "alice", "0"), row(1, "botty", "2")] };
const amount = (wei: string | bigint): string => String(wei);

describe("whose row of a finished hand is whose", () => {
  it("finds my row by name, wherever I sit now, and none for a hand I was not in", () => {
    expect(resultSeatOf(result, "botty")).toBe(1);
    expect(resultSeatOf(result, "me")).toBeNull();
    expect(resultSeatOf(result, null)).toBeNull();
    expect(resultSeatOf(null, "botty")).toBeNull();
  });

  it("does not give a row to whoever took its seat", () => {
    expect(takenSince(result, [{ seat: 1, username: "me" }], 1)).toBe(true);
    expect(takenSince(result, [{ seat: 1, username: "botty" }], 1)).toBe(false);
    // Nobody there now, and a seat that had no row.
    expect(takenSince(result, [], 1)).toBe(false);
    expect(takenSince(result, [{ seat: 2, username: "me" }], 2)).toBe(false);
  });

  it("says You only for my own row", () => {
    expect(resultLines(result, resultSeatOf(result, "me"), amount)).toEqual(["botty wins 2"]);
    expect(handSummary(result, resultSeatOf(result, "me"), amount)).toBe("botty won 2");
  });
});
