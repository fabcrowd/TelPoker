import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  NO_ACTOR,
  NO_PREV_BUTTON,
  Phase,
  VSTEP_KIND,
  applyAction,
  applyDeal,
  applyTimeout,
  decodeVHand,
  encodeVHand,
  foldedToMask,
  openHand,
  postBlind,
  settle,
  deal,
  deriveDeck,
  holeCommitment,
  rank7,
  type ActionValue,
  type HandState,
  type VHand,
  type VStep,
} from "../../src/index.js";

const file = new URL("../../../../contracts/test/vectors/hands.json", import.meta.url);
const parsed = JSON.parse(readFileSync(file, "utf8")) as { version: number; hands: `0x${string}`[]; handFees?: string[] };
const hands = parsed.hands.map((h) => decodeVHand(h));
// Optional and parallel to hands: the table's hand fee in wei for each hand; absent means no fee.
const handFees = hands.map((_, i) => BigInt(parsed.handFees?.[i] ?? "0"));

function expectState(s: HandState, step: VStep): void {
  expect(s.phase).toBe(step.phase);
  expect(s.toAct === null || s.phase !== Phase.Betting ? NO_ACTOR : s.toAct).toBe(step.toAct);
  expect(s.betToMatch).toBe(step.betToMatch);
  expect(s.stacks).toEqual(step.stacks);
  expect(s.committed).toEqual(step.committed);
  expect(foldedToMask(s.folded)).toBe(step.foldedMask);
}

function stepOnce(s: HandState, step: VStep): HandState {
  switch (step.kind) {
    case VSTEP_KIND.Blind: {
      const { state, posted } = postBlind(s);
      expect([posted.pos, posted.amount]).toEqual([step.pos, step.amount]);
      return state;
    }
    case VSTEP_KIND.Deal:
      return applyDeal(s, step.action);
    case VSTEP_KIND.Act:
      return applyAction(s, { pos: step.pos, action: step.action as ActionValue, amount: step.amount });
    default:
      return applyTimeout(s);
  }
}

function replay(hand: VHand, handFee: bigint): void {
  const seats = hand.seatNumbers.map((seat, i) => ({ seat, stack: hand.startStacks[i] as bigint }));
  let s = openHand(
    { smallBlind: hand.smallBlind, bigBlind: hand.bigBlind, rakeBps: hand.rakeBps, rakeCap: hand.rakeCap, handFee },
    seats,
    hand.prevButtonSeat === NO_PREV_BUTTON ? null : hand.prevButtonSeat,
  );
  expect(s.buttonPos).toBe(hand.buttonPos);
  const deck = deriveDeck(hand.serverSeed, hand.playerSeeds);
  const dealt = deal(deck, seats.length);
  for (const step of hand.steps) {
    if (!step.ok) {
      expect(() => stepOnce(s, step)).toThrow();
      expectState(s, step);
      continue;
    }
    s = stepOnce(s, step);
    expectState(s, step);
    if (step.kind === VSTEP_KIND.Deal && step.action === 0) {
      const expected = dealt.holes.map(([a, b], i) =>
        holeCommitment(hand.serverSeed, hand.handId, hand.seatNumbers[i] as number, a, b),
      );
      const words = step.data.slice(2 + 128).match(/.{64}/g) ?? [];
      expect(words.map((w) => `0x${w}`)).toEqual(expected);
    }
  }
  const scores = dealt.holes.map((h) => rank7([...h, ...dealt.board]));
  const result = settle(s, scores);
  expect(result.state.stacks).toEqual(hand.finalStacks);
  expect(result.rake).toBe(hand.rake);
  expect(result.uncalled).toBe(hand.uncalled);
  expect(result.handFeeTotal).toBe(handFee * BigInt(seats.length));
}

describe("hands.json", () => {
  it("has the expected shape and size", () => {
    expect(parsed.version).toBe(1);
    expect(hands.length).toBeGreaterThanOrEqual(200);
    expect(new Set(hands.map((h) => h.handId)).size).toBe(hands.length);
    expect(hands.map((h) => h.handId)[0]).toBe(1n);
  });

  it("round trips through the ABI encoding", () => {
    expect(parsed.hands.every((h, i) => encodeVHand(decodeVHand(h)) === h && i >= 0)).toBe(true);
  });

  it("covers 2 to 9 seats, rejected steps, and every named scenario", () => {
    const sizes = new Set(hands.map((h) => h.seatNumbers.length));
    for (let n = 2; n <= 9; n++) expect(sizes.has(n)).toBe(true);
    expect(hands.flatMap((h) => h.steps).filter((s) => !s.ok).length).toBeGreaterThan(100);
    const names = hands.map((h) => h.name);
    for (const name of ["heads-up blinds and order, check down", "both blinds all in heads-up", "full raise reopens raising"]) {
      expect(names).toContain(name);
    }
  });

  it("replays every hand through the engine to the recorded states and result", () => {
    hands.forEach((hand, i) => replay(hand, handFees[i] as bigint));
  });

  it("includes hands with a hand fee, and the fee array matches the hands", () => {
    expect(parsed.handFees?.length ?? hands.length).toBe(hands.length);
    expect(handFees.filter((fee) => fee > 0n).length).toBeGreaterThanOrEqual(4);
  });
});
