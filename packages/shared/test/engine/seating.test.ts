import { describe, expect, it } from "vitest";
import { IllegalActionError, Phase, openHand, pickButtonPos, postBlind } from "../../src/index.js";
import { CONFIG, deepFreeze, seatsOf } from "./helpers.js";

describe("button rule", () => {
  const seats = [1, 3, 7];
  it("takes the lowest seat when there was no previous hand", () => {
    expect(pickButtonPos(seats, null)).toBe(0);
  });
  it("moves to the next seat above the previous button", () => {
    expect(pickButtonPos(seats, 1)).toBe(1);
    expect(pickButtonPos(seats, 3)).toBe(2);
  });
  it("uses the next seat above when the previous button seat has left", () => {
    expect(pickButtonPos(seats, 4)).toBe(2);
    expect(pickButtonPos(seats, 0)).toBe(0);
  });
  it("wraps to the lowest seat when none is above", () => {
    expect(pickButtonPos(seats, 7)).toBe(0);
    expect(pickButtonPos(seats, 9)).toBe(0);
  });
  it("is applied by openHand", () => {
    const s = openHand(CONFIG, seatsOf([100n, 100n, 100n], seats), 4);
    expect(s.buttonPos).toBe(2);
    expect(s.smallBlindPos).toBe(0);
    expect(s.bigBlindPos).toBe(1);
  });
});

describe("blind positions and amounts", () => {
  it("heads-up: the button posts the small blind", () => {
    const s = openHand(CONFIG, seatsOf([100n, 100n], [3, 7]), 3);
    expect([s.buttonPos, s.smallBlindPos, s.bigBlindPos]).toEqual([1, 1, 0]);
    expect(s.phase).toBe(Phase.Blinds);
    const first = postBlind(s);
    expect(first.posted).toEqual({ pos: 1, amount: 5n, kind: "small" });
    expect(first.state.phase).toBe(Phase.Blinds);
    expect(first.state.betToMatch).toBe(0n);
    const second = postBlind(first.state);
    expect(second.posted).toEqual({ pos: 0, amount: 10n, kind: "big" });
    expect(second.state.phase).toBe(Phase.AwaitDeal);
    expect(second.state.betToMatch).toBe(10n);
    expect(second.state.nextSeq).toBe(0);
  });

  it("three or more: the small blind is the seat after the button", () => {
    const s = openHand(CONFIG, seatsOf(new Array<bigint>(9).fill(100n)), 8);
    expect([s.buttonPos, s.smallBlindPos, s.bigBlindPos]).toEqual([0, 1, 2]);
  });

  it("a blind is min(blind, stack) and the bet to match stays the full big blind", () => {
    const s = openHand(CONFIG, seatsOf([100n, 3n, 6n]), null);
    const a = postBlind(s);
    const b = postBlind(a.state);
    expect(a.posted.amount).toBe(3n);
    expect(b.posted.amount).toBe(6n);
    expect(b.state.betToMatch).toBe(10n);
    expect(b.state.stacks).toEqual([100n, 0n, 0n]);
    expect(b.state.committed).toEqual([0n, 3n, 6n]);
  });

  it("refuses a third blind and bad snapshots", () => {
    const s = openHand(CONFIG, seatsOf([100n, 100n]), null);
    const done = postBlind(postBlind(s).state).state;
    expect(() => postBlind(done)).toThrow(IllegalActionError);
    expect(() => openHand(CONFIG, seatsOf([100n]), null)).toThrow(IllegalActionError);
    expect(() => openHand(CONFIG, seatsOf([100n, 0n]), null)).toThrow(IllegalActionError);
    expect(() => openHand(CONFIG, [{ seat: 2, stack: 1n }, { seat: 1, stack: 1n }], null)).toThrow(IllegalActionError);
  });

  it("never mutates its arguments", () => {
    const s = deepFreeze(openHand(CONFIG, seatsOf([100n, 100n, 100n]), null));
    expect(() => postBlind(postBlind(s).state)).not.toThrow();
  });
});
