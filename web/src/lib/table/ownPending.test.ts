import type { PublicSeatView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { tableState } from "./fixtures";
import { ownPending } from "./ownPending";

const T = 10n ** 18n;
const hand = (betToMatch: bigint) => ({ handId: "9", stage: "betting" as const, buttonSeat: 0, street: 1, board: [], pot: "0", betToMatch: (betToMatch * T).toString(), turn: null });
const seat = (stack: bigint, streetBet: bigint): PublicSeatView => ({ ...tableState().seats[0]!, stack: (stack * T).toString(), streetBet: (streetBet * T).toString() });

describe("the tag of my own press", () => {
  it("names a fold and a check without amounts", () => {
    expect(ownPending(0, 0n, hand(0n), seat(100n, 0n))).toEqual({ kind: "fold", text: "Fold" });
    expect(ownPending(1, 0n, hand(0n), seat(100n, 0n))).toEqual({ kind: "check", text: "Check" });
  });

  it("names a call by what it adds", () => {
    expect(ownPending(2, 0n, hand(10n), seat(100n, 4n))).toEqual({ kind: "call", text: "Call 6.00", added: 6n * T, to: 10n * T });
  });

  it("names a call of the whole stack all in, by the street total", () => {
    expect(ownPending(2, 0n, hand(10n), seat(5n, 2n))).toEqual({ kind: "allin", text: "All in 7.00", added: 5n * T, to: 7n * T });
    expect(ownPending(2, 0n, hand(10n), seat(8n, 2n))).toEqual({ kind: "allin", text: "All in 10.00", added: 8n * T, to: 10n * T });
  });

  it("tells a bet from a raise by the bet to match", () => {
    expect(ownPending(3, 12n * T, hand(0n), seat(100n, 0n))).toEqual({ kind: "bet", text: "Bet 12.00", added: 12n * T, to: 12n * T });
    expect(ownPending(3, 30n * T, hand(10n), seat(100n, 2n))).toEqual({ kind: "raise", text: "Raise to 30.00", added: 28n * T, to: 30n * T });
  });

  it("names a raise of the whole stack all in", () => {
    expect(ownPending(3, 102n * T, hand(10n), seat(100n, 2n))).toEqual({ kind: "allin", text: "All in 102.00", added: 100n * T, to: 102n * T });
  });
});
