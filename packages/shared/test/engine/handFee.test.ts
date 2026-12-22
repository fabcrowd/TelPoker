import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ActionKind,
  Phase,
  applyAction,
  applyDeal,
  legalActions,
  openHand,
  postBlind,
  settle,
  voidHand,
  type HandConfig,
  type HandState,
} from "../../src/index.js";

const sum = (xs: readonly bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);

/** Plays a hand to AwaitSettle: raises when the entropy says so, otherwise checks or calls. */
function playOut(start: HandState, entropy: readonly number[]): HandState {
  let s = start;
  let used = 0;
  for (let steps = 0; steps < 4000; steps++) {
    if (s.phase === Phase.AwaitSettle) return s;
    if (s.phase === Phase.Blinds) {
      s = postBlind(s).state;
    } else if (s.phase === Phase.AwaitDeal) {
      s = applyDeal(s, s.street);
    } else {
      const legal = legalActions(s);
      const pos = s.toAct;
      if (legal === null || pos === null) throw new Error("no actor");
      const pick = entropy[used++] ?? 0;
      if (pick % 7 === 0 && legal.raiseTo !== null) {
        s = applyAction(s, { pos, action: ActionKind.RaiseTo, amount: legal.raiseTo.max });
      } else if (pick % 7 === 1) {
        s = applyAction(s, { pos, action: ActionKind.Fold, amount: 0n });
      } else if (legal.check) {
        s = applyAction(s, { pos, action: ActionKind.Check, amount: 0n });
      } else {
        s = applyAction(s, { pos, action: ActionKind.Call, amount: 0n });
      }
    }
  }
  throw new Error("hand did not finish");
}

const baseConfig = (handFee: bigint | undefined): HandConfig => ({
  smallBlind: 5n,
  bigBlind: 10n,
  rakeBps: 500,
  rakeCap: 20n,
  ...(handFee === undefined ? {} : { handFee }),
});

const paramsArb = fc.record({
  fee: fc.integer({ min: 0, max: 10 }),
  stacks: fc.array(fc.integer({ min: 1, max: 300 }), { minLength: 2, maxLength: 9 }),
  entropy: fc.array(fc.integer({ min: 0, max: 1000 }), { maxLength: 200 }),
  scores: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 9, maxLength: 9 }),
});

describe("hand fee", () => {
  it("conserves chips: final stacks plus rake plus the fee total equal the start stacks", () => {
    fc.assert(
      fc.property(paramsArb, (p) => {
        const fee = BigInt(p.fee);
        const seats = p.stacks.map((stack, i) => ({ seat: i, stack: BigInt(stack) }));
        const dealt = seats.filter((s) => fee === 0n || s.stack > fee);
        fc.pre(dealt.length >= 2);
        const opened = openHand(baseConfig(fee), seats, null);
        expect(opened.seatNumbers).toEqual(dealt.map((s) => s.seat));
        expect(opened.startStacks).toEqual(dealt.map((s) => s.stack));
        expect(sum(opened.stacks)).toBe(sum(opened.startStacks) - fee * BigInt(dealt.length));
        const done = playOut(opened, p.entropy);
        const result = settle(done, p.scores.slice(0, dealt.length));
        expect(result.handFee).toBe(fee);
        expect(result.handFeeTotal).toBe(fee * BigInt(dealt.length));
        expect(sum(result.state.stacks) + result.rake + result.handFeeTotal).toBe(sum(opened.startStacks));
      }),
      { numRuns: 300 },
    );
  });

  it("a void returns every wei, the fee included", () => {
    fc.assert(
      fc.property(paramsArb, (p) => {
        const fee = BigInt(p.fee);
        const seats = p.stacks.map((stack, i) => ({ seat: i, stack: BigInt(stack) }));
        fc.pre(seats.filter((s) => fee === 0n || s.stack > fee).length >= 2);
        const opened = openHand(baseConfig(fee), seats, null);
        const midHand = postBlind(opened).state;
        const voided = voidHand(midHand);
        expect(voided.phase).toBe(Phase.Voided);
        expect(voided.stacks).toEqual(opened.startStacks);
      }),
      { numRuns: 100 },
    );
  });

  it("fee 0 and no fee give the same hand, stack for stack", () => {
    fc.assert(
      fc.property(paramsArb, (p) => {
        const seats = p.stacks.map((stack, i) => ({ seat: i, stack: BigInt(stack) }));
        const none = playOut(openHand(baseConfig(undefined), seats, null), p.entropy);
        const zero = playOut(openHand(baseConfig(0n), seats, null), p.entropy);
        const a = settle(none, p.scores.slice(0, seats.length));
        const b = settle(zero, p.scores.slice(0, seats.length));
        expect(b.state.stacks).toEqual(a.state.stacks);
        expect(b.payouts).toEqual(a.payouts);
        expect([b.rake, b.uncalled]).toEqual([a.rake, a.uncalled]);
        expect([a.handFee, a.handFeeTotal, b.handFeeTotal]).toEqual([0n, 0n, 0n]);
      }),
      { numRuns: 100 },
    );
  });

  it("does not deal in a seat whose stack is at or below the fee", () => {
    const state = openHand(baseConfig(5n), [
      { seat: 0, stack: 100n },
      { seat: 1, stack: 5n },
      { seat: 2, stack: 6n },
    ], null);
    expect(state.seatNumbers).toEqual([0, 2]);
    expect(state.stacks).toEqual([95n, 1n]);
  });
});
