import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ActionKind,
  IllegalActionError,
  Phase,
  applyAction,
  applyDeal,
  applyTimeout,
  computePayouts,
  legalActions,
  openHand,
  postBlind,
  settle,
  type HandConfig,
  type HandState,
} from "../../src/index.js";
import { deepFreeze } from "./helpers.js";

const MAX_STEPS = 4000;
const sum = (xs: readonly bigint[]): bigint => xs.reduce((a, b) => a + b, 0n);
const total = (s: HandState): bigint => sum(s.stacks) + sum(s.committed);

interface Params {
  readonly config: HandConfig;
  readonly stacks: readonly bigint[];
  readonly prevButton: number | null;
  readonly entropy: readonly number[];
  readonly scores: readonly number[];
}

const paramsArb: fc.Arbitrary<Params> = fc
  .record({
    bb: fc.integer({ min: 1, max: 20 }),
    sbFraction: fc.integer({ min: 1, max: 100 }),
    rakeBps: fc.constantFrom(0, 100, 500, 1000, 5000),
    rakeCap: fc.integer({ min: 0, max: 60 }),
    stacks: fc.array(fc.integer({ min: 1, max: 300 }), { minLength: 2, maxLength: 9 }),
    prevButton: fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }),
    entropy: fc.array(fc.integer({ min: 0, max: 1_000_000 }), { minLength: 0, maxLength: 400 }),
    scores: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 9, maxLength: 9 }),
  })
  .map((r) => ({
    config: {
      smallBlind: BigInt(Math.max(1, Math.floor((r.bb * r.sbFraction) / 100))),
      bigBlind: BigInt(r.bb),
      rakeBps: r.rakeBps,
      rakeCap: BigInt(r.rakeCap),
    },
    stacks: r.stacks.map(BigInt),
    prevButton: r.prevButton,
    entropy: r.entropy,
    scores: r.scores,
  }));

/** Few seats with stacks around the blinds, so that short blinds and short callers are common. */
const shortBlindArb: fc.Arbitrary<Params> = fc
  .tuple(paramsArb, fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 2, maxLength: 4 }))
  .map(([p, stacks]) => ({ ...p, config: { ...p.config, smallBlind: 5n, bigBlind: 10n }, stacks: stacks.map(BigInt) }));

function expectThrows(fn: () => unknown): void {
  expect(fn).toThrow(IllegalActionError);
}

/** One illegal attempt chosen from the entropy; every one must throw. */
function tryIllegal(s: HandState, pick: number): void {
  const legal = legalActions(s);
  if (legal === null || s.toAct === null) return;
  const pos = s.toAct;
  const other = (pos + 1) % s.seatNumbers.length;
  const attempts: (() => unknown)[] = [
    () => applyAction(s, { pos: other, action: ActionKind.Fold, amount: 0n }),
    () => applyDeal(s, s.street),
    () => applyAction(s, { pos, action: ActionKind.RaiseTo, amount: s.betToMatch }),
    () => applyAction(s, { pos, action: ActionKind.Fold, amount: 1n }),
  ];
  if (!legal.check) attempts.push(() => applyAction(s, { pos, action: ActionKind.Check, amount: 0n }));
  if (legal.call === null) attempts.push(() => applyAction(s, { pos, action: ActionKind.Call, amount: 0n }));
  if (legal.raiseTo !== null) {
    const { min, max } = legal.raiseTo;
    attempts.push(() => applyAction(s, { pos, action: ActionKind.RaiseTo, amount: max + 1n }));
    if (min > s.betToMatch + 1n) {
      attempts.push(() => applyAction(s, { pos, action: ActionKind.RaiseTo, amount: min - 1n }));
    }
  }
  expectThrows(attempts[pick % attempts.length] as () => unknown);
}

function chooseAction(s: HandState, pick: number, steps: number, entropyLeft: boolean): HandState {
  const legal = legalActions(s);
  const pos = s.toAct;
  if (legal === null || pos === null) throw new Error("no actor");
  const passive = !entropyLeft || steps > 300;
  const roll = pick % 20;
  if (!passive && roll === 0) return applyTimeout(s);
  if (!passive && roll <= 3) return applyAction(s, { pos, action: ActionKind.Fold, amount: 0n });
  if (!passive && roll <= 8 && legal.raiseTo !== null) {
    const { min, max } = legal.raiseTo;
    const spread = max - min;
    const choices = [min, max, min + (spread * BigInt(pick % 7)) / 7n];
    return applyAction(s, { pos, action: ActionKind.RaiseTo, amount: choices[pick % 3] as bigint });
  }
  if (legal.check) return applyAction(s, { pos, action: ActionKind.Check, amount: 0n });
  return applyAction(s, { pos, action: ActionKind.Call, amount: 0n });
}

interface Played {
  readonly final: HandState;
  readonly start: bigint;
}

function play(p: Params, onState: (s: HandState) => void): Played {
  const seats = p.stacks.map((stack, i) => ({ seat: i * 2, stack }));
  let s = deepFreeze(openHand(p.config, seats, p.prevButton));
  const start = sum(p.stacks);
  let used = 0;
  const next = (): number => {
    const v = p.entropy[used];
    used += 1;
    return v ?? 0;
  };
  for (let steps = 0; steps < MAX_STEPS; steps++) {
    onState(s);
    if (s.phase === Phase.AwaitSettle) return { final: s, start };
    if (s.phase === Phase.Blinds) {
      s = deepFreeze(postBlind(s).state);
    } else if (s.phase === Phase.AwaitDeal) {
      s = deepFreeze(applyDeal(s, s.street));
    } else {
      const pick = next();
      if (pick % 5 === 0) {
        const before = JSON.stringify(s, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
        tryIllegal(s, pick);
        const after = JSON.stringify(s, (_, v: unknown) => (typeof v === "bigint" ? v.toString() : v));
        expect(after).toBe(before);
      }
      s = deepFreeze(chooseAction(s, next(), steps, used < p.entropy.length));
    }
  }
  throw new Error("hand did not reach AwaitSettle");
}

describe("engine properties", () => {
  it("conserves chips, never goes negative, always has a legal action, reaches AwaitSettle", () => {
    fc.assert(
      fc.property(paramsArb, (p) => {
        const { final, start } = play(p, (s) => {
          expect(total(s)).toBe(start0(p));
          expect(s.stacks.every((x) => x >= 0n)).toBe(true);
          expect(s.committed.every((x) => x >= 0n)).toBe(true);
          if (s.phase === Phase.Betting) {
            const legal = legalActions(s);
            expect(legal).not.toBeNull();
            expect(legal?.fold || legal?.check || legal?.call !== null || legal?.raiseTo !== null).toBe(true);
          }
        });
        expect(final.phase).toBe(Phase.AwaitSettle);
        expect(total(final)).toBe(start);
      }),
      { numRuns: 400 },
    );
  });

  it("asks nobody when the one seat that can bet has matched every opponent", async () => {
    await fc.assert(
      fc.property(shortBlindArb, (p) => {
        const { final, start } = play(p, (s) => {
          if (s.phase !== Phase.Betting) return;
          const bettors = s.stacks.map((_, i) => i).filter((i) => !s.folded[i] && (s.stacks[i] as bigint) > 0n);
          if (bettors.length !== 1) return;
          const lone = bettors[0] as number;
          const others = s.streetCommitted.filter((_, i) => i !== lone && !s.folded[i]);
          expect(others.some((x) => x > (s.streetCommitted[lone] as bigint))).toBe(true);
        });
        expect(total(final)).toBe(start);
      }),
      { numRuns: 1000 },
    );
  });

  it("settle pays out exactly the stacks minus rake, caps and zeroes rake as specified", () => {
    fc.assert(
      fc.property(paramsArb, (p) => {
        const { final, start } = play(p, () => undefined);
        const result = settle(final, p.scores.slice(0, final.seatNumbers.length));
        expect(sum(result.state.stacks) + result.rake).toBe(start);
        expect(result.state.stacks.every((x) => x >= 0n)).toBe(true);
        expect(result.rake <= p.config.rakeCap).toBe(true);
        if (!final.flopDealt) expect(result.rake).toBe(0n);
        expect(result.state.phase).toBe(Phase.Settled);
      }),
      { numRuns: 400 },
    );
  });

  it("payouts depend only on committed, folded and scores", () => {
    fc.assert(
      fc.property(paramsArb, fc.integer({ min: 0, max: 1000 }), (p, noise) => {
        const { final } = play(p, () => undefined);
        const n = final.seatNumbers.length;
        const scores = p.scores.slice(0, n);
        const result = settle(final, scores);
        const direct = computePayouts({
          committed: final.committed,
          folded: final.folded,
          scores,
          rakeBps: p.config.rakeBps,
          rakeCap: p.config.rakeCap,
          flopDealt: final.flopDealt,
        });
        expect(direct.payouts).toEqual(result.payouts);
        const scrambled = scores.map((v, i) => (final.folded[i] ? v + noise : v));
        const again = computePayouts({
          committed: final.committed,
          folded: final.folded,
          scores: scrambled,
          rakeBps: p.config.rakeBps,
          rakeCap: p.config.rakeCap,
          flopDealt: final.flopDealt,
        });
        expect(again.payouts).toEqual(direct.payouts);
      }),
      { numRuns: 200 },
    );
  });
});

function start0(p: Params): bigint {
  return sum(p.stacks);
}
