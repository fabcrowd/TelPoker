import type { PublicSeatView, PublicTableState } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { emptyTracker, trackState, type ActionTracker } from "./actionLog";
import { tableState } from "./fixtures";

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(Math.round(n * 1000)) * (E / 1000n)).toString();

function seat(n: number, name: string, p: Partial<PublicSeatView> = {}): PublicSeatView {
  return { seat: n, username: name, country: "NL", stack: w(100), leaving: false, inHand: true, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false, ...p };
}

interface Spec {
  street?: number;
  board?: number[];
  toMatch: number;
  turn: number | null;
  seq: number;
  seats: PublicSeatView[];
  handId?: string;
}

function state(s: Spec): PublicTableState {
  const base = tableState();
  return {
    ...base,
    rules: { ...base.rules, smallBlind: w(1), bigBlind: w(2) },
    seats: s.seats,
    hand: {
      handId: s.handId ?? "7",
      stage: "betting",
      buttonSeat: 0,
      street: s.street ?? 0,
      board: s.board ?? [],
      pot: "0",
      betToMatch: w(s.toMatch),
      turn: s.turn === null ? null : { seat: s.turn, seq: s.seq, deadlineMs: 0, legal: { fold: true, check: false, call: null, raiseMin: null, raiseMax: null } },
    },
  };
}

const run = (states: PublicTableState[]): ActionTracker => states.reduce(trackState, emptyTracker());
const texts = (t: ActionTracker): string[] => t.entries.flatMap((e) => (e.type === "action" ? [`${e.username}: ${e.tag.text}`] : []));

describe("trackState", () => {
  const blinds = state({
    toMatch: 2,
    turn: 0,
    seq: 1,
    seats: [seat(0, "ann"), seat(1, "bo", { streetBet: w(1), committed: w(1) }), seat(2, "cy", { streetBet: w(2), committed: w(2) })],
  });

  it("names the blinds when a hand first appears", () => {
    const t = run([blinds]);
    expect(texts(t)).toEqual(["bo: Small blind 1.00", "cy: Big blind 2.00"]);
    expect(t.tags[1]?.kind).toBe("sb");
    expect(t.tags[2]?.kind).toBe("bb");
  });

  it("reads call, raise and fold from the chips and the folded flag", () => {
    const annCalls = state({ toMatch: 2, turn: 1, seq: 2, seats: [seat(0, "ann", { streetBet: w(2), committed: w(2) }), seat(1, "bo", { streetBet: w(1), committed: w(1) }), seat(2, "cy", { streetBet: w(2), committed: w(2) })] });
    const boRaises = state({ toMatch: 6, turn: 2, seq: 3, seats: [seat(0, "ann", { streetBet: w(2), committed: w(2) }), seat(1, "bo", { streetBet: w(6), committed: w(6) }), seat(2, "cy", { streetBet: w(2), committed: w(2) })] });
    const cyFolds = state({ toMatch: 6, turn: 0, seq: 4, seats: [seat(0, "ann", { streetBet: w(2), committed: w(2) }), seat(1, "bo", { streetBet: w(6), committed: w(6) }), seat(2, "cy", { folded: true, streetBet: w(2), committed: w(2) })] });
    const t = run([blinds, annCalls, boRaises, cyFolds]);
    expect(texts(t).slice(2)).toEqual(["ann: Call 2.00", "bo: Raise to 6.00", "cy: Fold"]);
    expect(t.tags[0]?.text).toBe("Call 2.00");
  });

  it("reads the last call of a street even though the street bets reset in the same message", () => {
    const before = state({ toMatch: 6, turn: 0, seq: 4, seats: [seat(0, "ann", { streetBet: w(2), committed: w(2) }), seat(1, "bo", { streetBet: w(6), committed: w(6) })] });
    const after = state({ street: 1, board: [1, 2, 3], toMatch: 0, turn: 1, seq: 5, seats: [seat(0, "ann", { committed: w(6) }), seat(1, "bo", { committed: w(6) })] });
    const t = run([before, after]);
    expect(texts(t).at(-1)).toBe("ann: Call 4.00");
    expect(t.entries.at(-1)).toEqual({ type: "street", street: 1, board: [1, 2, 3] });
  });

  it("clears the street's tags when the next street starts", () => {
    const before = state({ toMatch: 2, turn: 0, seq: 4, seats: [seat(0, "ann", { streetBet: w(2), committed: w(2) }), seat(1, "bo", { streetBet: w(2), committed: w(2) })] });
    const flop = state({ street: 1, board: [1, 2, 3], toMatch: 0, turn: 1, seq: 5, seats: [seat(0, "ann", { committed: w(2) }), seat(1, "bo", { committed: w(2) })] });
    expect(run([before, flop]).tags[1]).toBeUndefined();
  });

  it("calls a turn that passes with no chips a check", () => {
    const flop = state({ street: 1, board: [1, 2, 3], toMatch: 0, turn: 1, seq: 5, seats: [seat(0, "ann", { committed: w(2) }), seat(1, "bo", { committed: w(2) })] });
    const boChecks = state({ street: 1, board: [1, 2, 3], toMatch: 0, turn: 0, seq: 6, seats: [seat(0, "ann", { committed: w(2) }), seat(1, "bo", { committed: w(2) })] });
    const annChecks = state({ street: 2, board: [1, 2, 3, 4], toMatch: 0, turn: 1, seq: 7, seats: [seat(0, "ann", { committed: w(2) }), seat(1, "bo", { committed: w(2) })] });
    expect(texts(run([flop, boChecks, annChecks]))).toEqual(["bo: Check", "ann: Check"]);
  });

  it("reads an all-in", () => {
    const a = state({ toMatch: 2, turn: 0, seq: 1, seats: [seat(0, "ann", { stack: w(20) }), seat(1, "bo", { streetBet: w(2), committed: w(2) })] });
    const b = state({ toMatch: 20, turn: 1, seq: 2, seats: [seat(0, "ann", { stack: "0", allIn: true, streetBet: w(20), committed: w(20) }), seat(1, "bo", { streetBet: w(2), committed: w(2) })] });
    expect(texts(run([a, b])).at(-1)).toBe("ann: All in 20.00");
  });

  it("starts a fresh log for a new hand and keeps the old one as the previous hand", () => {
    const next = state({ handId: "8", toMatch: 2, turn: 0, seq: 1, seats: blinds.seats });
    const t = run([blinds, next]);
    expect(t.previous?.handId).toBe("7");
    expect(t.handId).toBe("8");
    expect(texts(t)).toHaveLength(2);
  });
});
