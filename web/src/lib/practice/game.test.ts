// @vitest-environment node
import { ADIRI_DISPLAY_UNIT, BIG_BLIND_SEQ, SMALL_BLIND_SEQ, type Move } from "@telcoinpoker/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { botActs, frame, heroActs, newPractice, startHand, type PracticeState } from "./index";

const CHIP = ADIRI_DISPLAY_UNIT.weiPerUnit;
const START = 10_000n * CHIP;
const SEATS = [0, 1, 3, 5];
const HANDS = 300;
const MAX_STEPS_PER_HAND = 200;

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);

function testRng(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
}

/** Any legal action, with many all-ins so that stacks empty and get refilled. */
function randomMove(state: PracticeState, rng: () => number): Move {
  const { legal } = frame(state).turn!;
  const moves: Move[] = [{ action: 0, amount: 0n }];
  if (legal.check) moves.push({ action: 1, amount: 0n });
  if (legal.call !== null) moves.push({ action: 2, amount: 0n }, { action: 2, amount: 0n });
  if (legal.raiseMin !== null && legal.raiseMax !== null) {
    moves.push({ action: 3, amount: BigInt(legal.raiseMin) }, { action: 3, amount: BigInt(legal.raiseMax) }, { action: 3, amount: BigInt(legal.raiseMax) });
  }
  return moves[Math.floor(rng() * moves.length)]!;
}

function step(state: PracticeState, rng: () => number): PracticeState {
  const view = frame(state);
  return view.toAct === view.mySeat ? heroActs(state, randomMove(state, rng)) : botActs(state);
}

/** Every state of `hands` hands: per hand, the state before the start and each one after. */
function play(seed: number, hands: number): PracticeState[][] {
  const rng = testRng(seed);
  let state = newPractice(seed);
  const out: PracticeState[][] = [];
  for (let h = 0; h < hands; h++) {
    const states = [state];
    state = startHand(state);
    states.push(state);
    while (!frame(state).canStart) {
      const next = step(state, rng);
      if (next === state || states.length > MAX_STEPS_PER_HAND) throw new Error(`hand ${h + 1} has no next step`);
      state = next;
      states.push(state);
    }
    out.push(states);
  }
  return out;
}

const chipsInPlay = (state: PracticeState): bigint => {
  const view = frame(state);
  const stacks = sum(view.table.seats.map((s) => BigInt(s.stack)));
  if (view.result === null) return stacks + BigInt(view.table.hand?.pot ?? "0");
  return stacks + sum(view.result.seats.map((s) => BigInt(s.payout)));
};

let hands: PracticeState[][] = [];
beforeAll(() => {
  hands = play(7, HANDS);
}, 240_000);

describe("practice table", () => {
  it("seats the visitor and three labeled computer players with 10,000 chips each at a six-seat table", () => {
    const view = frame(newPractice(1));
    expect(view.table.rules).toMatchObject({ smallBlind: String(50n * CHIP), bigBlind: String(100n * CHIP), maxSeats: 6, rakeBps: 0, handFee: "0" });
    expect(view.table.seats.map((s) => [s.seat, s.bot, BigInt(s.stack)])).toEqual(SEATS.map((seat) => [seat, seat !== 0, START]));
    expect(view).toMatchObject({ mySeat: 0, hole: null, turn: null, toAct: null, botDelayMs: null, result: null, canStart: true });
  });

  it("conserves chips over 300 hands, and each refill adds exactly one starting stack", () => {
    let total = 4n * START;
    let refills = 0;
    for (const states of hands) {
      const before = frame(states[0]!).table.seats;
      const empty = frame(states[0]!).result === null ? [] : states[0]!.stacks.flatMap((s, i) => (s === 0n ? [SEATS[i]!] : []));
      expect(before).toHaveLength(4);
      expect(frame(states[1]!).refilled).toEqual(empty);
      total += START * BigInt(empty.length);
      refills += empty.length;
      for (const state of states.slice(1)) {
        expect(chipsInPlay(state)).toBe(total);
        expect(sum(state.stacks) <= total).toBe(true);
      }
    }
    expect(refills).toBeGreaterThan(5);
  });

  it("meets side pots and all-in run-outs in those hands", () => {
    let sidePots = 0;
    let runOuts = 0;
    for (const states of hands) {
      const { result } = frame(states.at(-1)!);
      if ((result!.pots?.length ?? 0) > 1) sidePots += 1;
      // The last step ends the hand. A board that it completes was run out with nobody left to bet.
      const contested = result!.seats.filter((s) => !s.folded).length > 1;
      if (contested && result!.board.length === 5 && frame(states.at(-2)!).table.hand!.board.length < 5) runOuts += 1;
    }
    expect(sidePots).toBeGreaterThan(0);
    expect(runOuts).toBeGreaterThan(0);
  });

  it("never shows a negative stack, and every hand ends with a result that pays out the pot", () => {
    for (const states of hands) {
      for (const state of states) for (const seat of frame(state).table.seats) expect(BigInt(seat.stack) >= 0n).toBe(true);
      const end = frame(states.at(-1)!);
      expect(end.toAct).toBeNull();
      expect(end.table.lastResult).toEqual(end.result);
      expect(end.table.hand).toMatchObject({ handId: end.result!.handId, stage: "settling", turn: null });
      expect(sum(end.result!.seats.map((s) => BigInt(s.payout)))).toBe(BigInt(end.table.hand!.pot));
    }
  });

  it("moves the button each hand and takes the blinds from the two seats after it (all four are always dealt in, so no heads-up)", () => {
    hands.forEach((states, h) => {
      const hand = frame(states[1]!).table.hand!;
      const button = SEATS[h % 4]!;
      expect(hand.buttonSeat).toBe(button);
      expect(frame(states[1]!).table.seats.every((s) => s.inHand)).toBe(true);
      const blinds = hand.actions!.filter((a) => a.seq < 0).map((a) => [a.seq, a.seat]);
      expect(blinds).toEqual([
        [SMALL_BLIND_SEQ, SEATS[(h + 1) % 4]],
        [BIG_BLIND_SEQ, SEATS[(h + 2) % 4]],
      ]);
    });
  });

  it("gives the same states for the same seed and the same hero actions, and other cards for another seed", () => {
    expect(play(7, 8)).toEqual(hands.slice(0, 8));
    const cards = (seed: number) => Array.from({ length: 5 }, (_, i) => frame(startHand(newPractice(seed + i))).hole!.cards);
    expect(cards(100)).not.toEqual(cards(200));
  });

  it("keeps the computer players' cards out of everything a page gets until a showdown", () => {
    let showdowns = 0;
    let foldOuts = 0;
    for (const states of hands) {
      for (const state of states.slice(1)) {
        const view = frame(state);
        const hidden = state.hand!.holes.filter((_, pos) => state.hand!.engine.seatNumbers[pos] !== 0);
        const current = view.table.lastResult?.handId === view.table.hand?.handId;
        const text = JSON.stringify([current ? view.table : { ...view.table, lastResult: null }, view.hole, view.actions]);
        if (view.result === null) {
          expect(view.table.seats.some((s) => s.hole !== undefined)).toBe(false);
          for (const cards of hidden) expect(text).not.toContain(JSON.stringify(cards));
          continue;
        }
        const live = view.result.seats.filter((s) => !s.folded).length;
        if (live > 1) showdowns += 1;
        else foldOuts += 1;
        for (const row of view.result.seats) {
          if (row.seat === 0) expect(row.hole).toEqual(view.hole!.cards);
          else if (row.hole !== null) expect(live > 1 && row.shown).toEqual([true, true]);
        }
      }
    }
    expect(showdowns).toBeGreaterThan(20);
    expect(foldOuts).toBeGreaterThan(20);
  });

  it("refuses an illegal action of the visitor without changing anything", () => {
    let state = startHand(newPractice(3));
    expect(startHand(state)).toBe(state);
    while (frame(state).toAct !== 0) {
      expect(heroActs(state, { action: 0, amount: 0n })).toBe(state);
      state = botActs(state);
    }
    expect(botActs(state)).toBe(state);
    const { legal } = frame(state).turn!;
    const bad: Move[] = [
      { action: 3, amount: BigInt(legal.raiseMax!) + 1n },
      { action: 3, amount: 1n },
      { action: 0, amount: 5n },
      legal.check ? { action: 2, amount: 0n } : { action: 1, amount: 0n },
      { action: 9 as Move["action"], amount: 0n },
    ];
    for (const move of bad) expect(heroActs(state, move), String(move.action)).toBe(state);
  });

  it("asks a page to wait at most 1,500 ms for a computer player, and gives the visitor no delay", () => {
    let delays = 0;
    for (const state of hands.flat()) {
      const view = frame(state);
      if (view.toAct === null || view.toAct === 0) {
        expect(view.botDelayMs).toBeNull();
        continue;
      }
      delays += 1;
      expect(view.botDelayMs).toBeGreaterThan(0);
      expect(view.botDelayMs).toBeLessThanOrEqual(1500);
    }
    expect(delays).toBeGreaterThan(HANDS);
  });

  it("puts the visitor's turn and legal actions in the frame", () => {
    for (const state of hands.flat()) {
      const view = frame(state);
      if (view.toAct === 0) expect(view.turn).toEqual(view.table.hand!.turn);
      else expect(view.turn).toBeNull();
      if (view.toAct !== null) expect(view.table.hand!.turn!.seat).toBe(view.toAct);
    }
  });
});
