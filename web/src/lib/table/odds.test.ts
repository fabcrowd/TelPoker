import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ActionArea } from "../../components/table/ActionArea";
import { tableState } from "./fixtures";
import { potOddsPercent, winnableWei } from "./odds";

afterEach(cleanup);

const E = 10n ** 18n;
const w = (n: number): bigint => BigInt(n) * E;
const seats = (...committed: number[]) => committed.map((n, seat) => ({ seat, committed: w(n).toString() }));

describe("what a call can win", () => {
  it("is the whole pot for a stack that covers every seat", () => {
    expect(winnableWei(seats(100, 500, 150), 0, w(400))).toBe(w(750));
  });

  it("is capped, per seat, at what a short stack will have put in", () => {
    expect(winnableWei(seats(50, 1000, 150), 0, w(400))).toBe(w(650));
  });

  it("counts a folded seat's chips up to the cap, and a smaller stake in full", () => {
    // Seat 1 folded after putting in more than I will have; seat 2 put in less than I already have.
    expect(winnableWei(seats(50, 900, 20), 0, w(100))).toBe(w(220));
  });

  it("is what the action area shows, with the pot odds on the same amount", () => {
    const s = tableState();
    const first = s.seats[0]!;
    const state = {
      ...s,
      seats: [50, 1000, 150].map((n, seat) => ({ ...first, seat, inHand: true, folded: seat === 2, committed: w(n).toString(), streetBet: "0" })),
      hand: {
        handId: "9",
        stage: "betting" as const,
        buttonSeat: 0,
        street: 1,
        board: [],
        pot: w(1200).toString(),
        betToMatch: w(950).toString(),
        turn: { seat: 0, seq: 2, legal: { fold: true, check: false, call: w(400).toString(), raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 30_000 },
      },
    };
    render(createElement(ActionArea, { state, mySeat: 0, nowMs: Date.now(), hint: "", onAct: () => {} }));
    expect(screen.getByTestId("to-call").textContent).toBe("400.00 to win 650.00");
    expect(screen.getByTestId("pot-odds").textContent).toBe(potOddsPercent(w(400), w(650)));
  });
});
