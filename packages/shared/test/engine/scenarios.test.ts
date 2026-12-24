import { describe, expect, it } from "vitest";
import {
  ActionKind,
  IllegalActionError,
  Phase,
  applyAction,
  applyDeal,
  applyTimeout,
  settle,
  type HandConfig,
  type HandState,
} from "../../src/index.js";
import { CONFIG, blinds, call, check, deepFreeze, fold, legal, preflop, raise } from "./helpers.js";

const expectActor = (s: HandState, pos: number): void => {
  expect(s.phase).toBe(Phase.Betting);
  expect(s.toAct).toBe(pos);
};
const expectDeal = (s: HandState, street: number): void => {
  expect(s.phase).toBe(Phase.AwaitDeal);
  expect(s.street).toBe(street);
  expect(s.toAct).toBeNull();
};
const runOut = (s: HandState, fromStreet: number): HandState => {
  let state = s;
  for (let street = fromStreet; street <= 3; street++) {
    expectDeal(state, street);
    state = applyDeal(state, street);
  }
  return state;
};

describe("heads-up order", () => {
  it("button acts first preflop, big blind first after the flop", () => {
    let s = preflop([100n, 100n]);
    expect(s.buttonPos).toBe(0);
    expectActor(s, 0);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 5n, raiseTo: { min: 20n, max: 100n } });
    s = call(s, 0);
    expectActor(s, 1);
    expect(legal(s)).toEqual({ fold: true, check: true, call: null, raiseTo: { min: 20n, max: 100n } });
    s = check(s, 1);
    expectDeal(s, 1);
    expect(s.betToMatch).toBe(0n);
    s = applyDeal(s, 1);
    expect(s.boardCount).toBe(3);
    expectActor(s, 1);
    expect(legal(s).raiseTo).toEqual({ min: 10n, max: 90n });
    s = check(s, 1);
    expectActor(s, 0);
    s = check(s, 0);
    expectDeal(s, 2);
    s = applyDeal(s, 2);
    expectActor(s, 1);
    s = check(check(s, 1), 0);
    s = applyDeal(s, 3);
    expectActor(s, 1);
    s = check(check(s, 1), 0);
    expect(s.phase).toBe(Phase.AwaitSettle);
    expect(s.nextSeq).toBe(8);
    expect(s.boardCount).toBe(5);
  });
});

describe("three-handed order and the big blind option", () => {
  it("walks UTG (the button), small blind, big blind, then small blind first after the flop", () => {
    let s = preflop([100n, 100n, 100n]);
    expect([s.buttonPos, s.smallBlindPos, s.bigBlindPos]).toEqual([0, 1, 2]);
    expectActor(s, 0);
    s = call(s, 0);
    expectActor(s, 1);
    expect(legal(s).call).toBe(5n);
    s = call(s, 1);
    expectActor(s, 2);
    expect(legal(s)).toEqual({ fold: true, check: true, call: null, raiseTo: { min: 20n, max: 100n } });
    s = check(s, 2);
    expectDeal(s, 1);
    s = applyDeal(s, 1);
    expectActor(s, 1);
    s = check(s, 1);
    expectActor(s, 2);
    s = check(s, 2);
    expectActor(s, 0);
  });

  it("the big blind may raise its option, which reopens the action", () => {
    let s = preflop([100n, 100n, 100n]);
    s = call(call(s, 0), 1);
    s = raise(s, 2, 30n);
    expect(s.betToMatch).toBe(30n);
    expect(s.lastFullRaise).toBe(20n);
    expectActor(s, 0);
    s = call(s, 0);
    expect(s.stacks[0]).toBe(70n);
    expectActor(s, 1);
    s = call(s, 1);
    expectDeal(s, 1);
    expect(s.committed).toEqual([30n, 30n, 30n]);
  });
});

describe("short blinds", () => {
  it("short small blind all in: it is skipped and the big blind keeps its option", () => {
    let s = preflop([100n, 3n, 100n]);
    expect(s.committed).toEqual([0n, 3n, 10n]);
    expectActor(s, 0);
    s = call(s, 0);
    expectActor(s, 2);
    expect(legal(s).check).toBe(true);
    s = check(s, 2);
    expectDeal(s, 1);
    s = applyDeal(s, 1);
    expectActor(s, 2);
    s = check(s, 2);
    expectActor(s, 0);
  });

  it("short big blind all in: bet to match stays 10 and the minimum raise-to is 20", () => {
    let s = preflop([100n, 100n, 6n]);
    expect(s.betToMatch).toBe(10n);
    expect(s.committed).toEqual([0n, 5n, 6n]);
    expectActor(s, 0);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 10n, raiseTo: { min: 20n, max: 100n } });
    s = call(s, 0);
    expectActor(s, 1);
    expect(legal(s).call).toBe(5n);
    s = call(s, 1);
    expectDeal(s, 1);
  });

  it("both blinds all in heads-up: no action, straight run-out, rake because the flop is dealt", () => {
    const config: HandConfig = { ...CONFIG, rakeBps: 5000 };
    let s = applyDeal(blinds([5n, 10n], config), 0);
    expect(s.stacks).toEqual([0n, 0n]);
    s = runOut(s, 1);
    expect(s.phase).toBe(Phase.AwaitSettle);
    expect(s.nextSeq).toBe(0);
    expect(s.flopDealt).toBe(true);
    const result = settle(s, [2, 1]);
    expect(result.uncalled).toBe(5n);
    expect(result.rake).toBe(5n);
    expect(result.payouts).toEqual([5n, 5n]);
    expect(result.state.stacks).toEqual([5n, 5n]);
  });
});

describe("a lone bettor who already covers every opponent", () => {
  const notAsked = (s: HandState): void => {
    expectDeal(s, 1);
    expect(runOut(s, 1).phase).toBe(Phase.AwaitSettle);
  };

  it("heads-up, big blind all in for less than the small blind: nobody is asked and the cards decide", () => {
    const s = preflop([100n, 3n]);
    expect(s.committed).toEqual([5n, 3n]);
    notAsked(s);
    const done = runOut(s, 1);
    expect(done.nextSeq).toBe(0);
    const lost = settle(done, [1, 2]);
    expect(lost.uncalled).toBe(2n);
    expect(lost.state.stacks).toEqual([97n, 6n]);
    expect(settle(done, [2, 1]).state.stacks).toEqual([103n, 0n]);
  });

  it("heads-up, big blind all in for exactly the small blind: nobody is asked", () => {
    notAsked(preflop([100n, 5n]));
  });

  it("heads-up, big blind all in above the small blind: the small blind is asked, as before", () => {
    let s = preflop([100n, 7n]);
    expectActor(s, 0);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 5n, raiseTo: { min: 20n, max: 100n } });
    s = call(s, 0);
    expectDeal(s, 1);
    expect(settle(runOut(s, 1), [2, 1]).uncalled).toBe(3n);
  });

  it("three-handed, the third seat folds: the small blind is not asked", () => {
    let s = preflop([100n, 100n, 3n]);
    expectActor(s, 0);
    s = fold(s, 0);
    notAsked(s);
  });

  it("three-handed, the third seat calls: two seats can bet and the small blind owes the full big blind", () => {
    let s = preflop([100n, 100n, 3n]);
    s = call(s, 0);
    expectActor(s, 1);
    expect(legal(s).call).toBe(5n);
  });

  it("three-handed, the third seat all in below the small blind: not asked; above it: asked", () => {
    notAsked(call(preflop([4n, 100n, 3n]), 0));
    const s = call(preflop([8n, 100n, 3n]), 0);
    expectActor(s, 1);
    expect(legal(s).call).toBe(5n);
  });

  it("a later street: a bet called all in for less ends the street, as before", () => {
    let s = preflop([100n, 30n]);
    s = applyDeal(check(call(s, 0), 1), 1);
    s = call(raise(check(s, 1), 0, 50n), 1);
    expectDeal(s, 2);
  });

  it("the big blind as the lone bettor facing a short all-in small blind: not asked, as before", () => {
    const s = preflop([3n, 100n]);
    expect(s.committed).toEqual([3n, 10n]);
    notAsked(s);
  });
});

describe("raise reopening", () => {
  it("a short all-in raise does not reopen for a seat that acted, and leaves raising open for one that had not", () => {
    let s = preflop([45n, 100n, 100n, 100n]);
    expectActor(s, 3);
    expect(legal(s).raiseTo).toEqual({ min: 20n, max: 100n });
    s = raise(s, 3, 30n);
    expect([s.betToMatch, s.lastFullRaise]).toEqual([30n, 20n]);
    expectActor(s, 0);
    expect(legal(s).raiseTo).toEqual({ min: 45n, max: 45n });
    s = raise(s, 0, 45n);
    expect([s.betToMatch, s.lastFullRaise]).toEqual([45n, 20n]);
    expectActor(s, 1);
    expect(legal(s).raiseTo).toEqual({ min: 65n, max: 100n });
    s = call(s, 1);
    expectActor(s, 2);
    s = call(s, 2);
    expectActor(s, 3);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 15n, raiseTo: null });
    expect(() => raise(s, 3, 60n)).toThrow(IllegalActionError);
    s = call(s, 3);
    expectDeal(s, 1);
    expect(s.committed).toEqual([45n, 45n, 45n, 45n]);
  });

  it("two short all-ins in a row still do not reopen", () => {
    let s = preflop([55n, 100n, 100n, 100n, 42n]);
    expectActor(s, 3);
    s = raise(s, 3, 30n);
    expectActor(s, 4);
    s = raise(s, 4, 42n);
    expect(s.lastFullRaise).toBe(20n);
    expectActor(s, 0);
    s = raise(s, 0, 55n);
    expect([s.betToMatch, s.lastFullRaise]).toEqual([55n, 20n]);
    expectActor(s, 1);
    expect(legal(s).raiseTo).toEqual({ min: 75n, max: 100n });
    s = call(s, 1);
    s = call(s, 2);
    expectActor(s, 3);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 25n, raiseTo: null });
    s = call(s, 3);
    expectDeal(s, 1);
  });

  it("a full raise reopens raising for every other seat", () => {
    let s = preflop([100n, 100n, 100n, 100n]);
    s = raise(s, 3, 30n);
    expectActor(s, 0);
    expect(legal(s).raiseTo).toEqual({ min: 50n, max: 100n });
    s = raise(s, 0, 50n);
    expect([s.betToMatch, s.lastFullRaise]).toEqual([50n, 20n]);
    s = fold(fold(s, 1), 2);
    expectActor(s, 3);
    expect(legal(s)).toEqual({ fold: true, check: false, call: 20n, raiseTo: { min: 70n, max: 100n } });
  });
});

describe("streets that end early", () => {
  it("a call all in for less pays only the stack", () => {
    let s = preflop([100n, 30n]);
    s = raise(s, 0, 60n);
    expectActor(s, 1);
    expect(legal(s).call).toBe(20n);
    s = call(s, 1);
    expect(s.stacks).toEqual([40n, 0n]);
    s = runOut(s, 1);
    const result = settle(s, [1, 2]);
    expect(result.uncalled).toBe(30n);
    expect(result.rake).toBe(3n);
    expect(result.payouts).toEqual([30n, 57n]);
    expect(result.state.stacks).toEqual([70n, 57n]);
  });

  it("one seat can bet and has matched: the street ends and the board runs out", () => {
    let s = preflop([30n, 100n, 100n]);
    s = raise(s, 0, 30n);
    expect(s.stacks[0]).toBe(0n);
    s = fold(s, 1);
    expectActor(s, 2);
    s = call(s, 2);
    expectDeal(s, 1);
    s = runOut(s, 1);
    expect(s.phase).toBe(Phase.AwaitSettle);
    expect(s.nextSeq).toBe(3);
  });

  it("fold to one seat preflop ends the hand with no rake", () => {
    let s = preflop([100n, 100n]);
    s = fold(s, 0);
    expect(s.phase).toBe(Phase.AwaitSettle);
    expect(s.flopDealt).toBe(false);
    const result = settle(s, [0, 0]);
    expect(result.rake).toBe(0n);
    expect(result.uncalled).toBe(5n);
    expect(result.payouts).toEqual([0n, 15n]);
    expect(result.state.stacks).toEqual([95n, 105n]);
  });

  it("fold to one seat after the flop pays rake on the called part", () => {
    let s = preflop([100n, 100n]);
    s = check(call(s, 0), 1);
    s = applyDeal(s, 1);
    s = raise(s, 1, 10n);
    s = fold(s, 0);
    expect(s.phase).toBe(Phase.AwaitSettle);
    const result = settle(s, [0, 0]);
    expect(result.uncalled).toBe(10n);
    expect(result.rake).toBe(1n);
    expect(result.payouts).toEqual([0n, 29n]);
    expect(result.state.stacks).toEqual([90n, 109n]);
  });
});

describe("timeout", () => {
  it("folds when a call is owed and checks when a check is free, each using a seq", () => {
    let s = preflop([100n, 100n, 100n]);
    expect(s.nextSeq).toBe(0);
    s = applyTimeout(s);
    expect(s.folded).toEqual([true, false, false]);
    expect(s.nextSeq).toBe(1);
    expectActor(s, 1);
    s = call(s, 1);
    expect(s.nextSeq).toBe(2);
    expectActor(s, 2);
    s = applyTimeout(s);
    expect(s.nextSeq).toBe(3);
    expect(s.folded).toEqual([true, false, false]);
    expectDeal(s, 1);
  });

  it("is refused outside Betting", () => {
    expect(() => applyTimeout(blinds([100n, 100n]))).toThrow(IllegalActionError);
  });
});

describe("illegal steps throw and change nothing", () => {
  const code = (fn: () => unknown): string => {
    try {
      fn();
    } catch (e) {
      if (e instanceof IllegalActionError) return e.code;
    }
    return "no error";
  };

  it("action out of turn, wrong phase, wrong street, bad amounts", () => {
    const s = deepFreeze(preflop([100n, 100n, 100n]));
    const act = (pos: number, action: 0 | 1 | 2 | 3, amount = 0n): unknown => applyAction(s, { pos, action, amount });
    expect(code(() => act(1, ActionKind.Call))).toBe("wrong-position");
    expect(code(() => act(0, ActionKind.Check))).toBe("bad-action");
    expect(code(() => act(0, ActionKind.RaiseTo, 15n))).toBe("bad-amount");
    expect(code(() => act(0, ActionKind.RaiseTo, 101n))).toBe("bad-amount");
    expect(code(() => act(0, ActionKind.Fold, 1n))).toBe("bad-amount");
    expect(code(() => applyDeal(s, 1))).toBe("wrong-phase");
    const waiting = deepFreeze(blinds([100n, 100n, 100n]));
    expect(code(() => applyAction(waiting, { pos: 0, action: ActionKind.Fold, amount: 0n }))).toBe("wrong-phase");
    expect(code(() => applyDeal(waiting, 1))).toBe("wrong-street");
    const bigBlindToAct = deepFreeze(call(call(s, 0), 1));
    expect(code(() => applyAction(bigBlindToAct, { pos: 2, action: ActionKind.Call, amount: 0n }))).toBe("bad-action");
  });
});
