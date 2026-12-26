// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dealCard, type RevealChain } from "./dealCard";

const FLY_MS = 240;
const TURN_MS = 260;
const GAP_MS = 160;
const FRAME_MS = 16;

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;

/** The browser draws: the frame callbacks run, and what is open now is on screen. */
function paint(): void {
  const due = [...frames.values()];
  frames.clear();
  due.forEach((run) => run(Date.now()));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  frames = new Map();
  nextFrame = 0;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    frames.set(++nextFrame, run);
    return nextFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void frames.delete(id));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Deals `count` board cards as useCardMotion does: each due to turn 160 ms after the one before. */
function deal(count: number, chain: RevealChain): { cards: HTMLElement[]; done: (() => void)[]; turned: () => number } {
  const onTurn = vi.fn();
  const cards = Array.from({ length: count }, () => document.createElement("span"));
  const done = cards.map((card, k) => dealCard(card, { from: null, startMs: k * GAP_MS, flyMs: FLY_MS, turnAtMs: k * GAP_MS + FLY_MS, turnMs: TURN_MS, onTurn, chain }));
  return { cards, done, turned: () => onTurn.mock.calls.length };
}
const open = (cards: HTMLElement[]): number => cards.filter((card) => card.querySelector(".tp-sweat-card") === null).length;

/** A browser that paints every frame; returns the time of each card's opening. */
function play(cards: HTMLElement[], ms: number): number[] {
  const openedAt: number[] = [];
  for (let at = 0; at <= ms; at += 1) {
    while (open(cards) > openedAt.length) openedAt.push(at);
    if (at % FRAME_MS === 0) paint();
    vi.advanceTimersByTime(1);
  }
  return openedAt;
}

describe("the cards of one deal turn in a chain", () => {
  it("opens at most one more card at the next paint when the clock jumps 500 ms in one step", () => {
    const { cards } = deal(3, { gapMs: GAP_MS, last: null });
    for (let painted = 0; painted < 3; painted++) {
      vi.advanceTimersByTime(500);
      expect(open(cards)).toBe(painted + 1);
      paint();
    }
  });

  it("keeps the 160 ms steps within a frame on a browser that keeps up", () => {
    const { cards, turned } = deal(3, { gapMs: GAP_MS, last: null });
    const openedAt = play(cards, 1200);
    expect(openedAt).toHaveLength(3);
    expect(openedAt[0]).toBe(FLY_MS + TURN_MS / 2);
    for (const step of [openedAt[1]! - openedAt[0]!, openedAt[2]! - openedAt[1]!]) {
      expect(step).toBeGreaterThanOrEqual(GAP_MS);
      expect(step).toBeLessThanOrEqual(GAP_MS + FRAME_MS);
    }
    expect(turned()).toBe(3);
  });

  it("turns the next street's card after the earlier street, which ends with every card open", () => {
    const chain: RevealChain = { gapMs: GAP_MS, last: null };
    const flop = deal(3, chain);
    vi.advanceTimersByTime(100);
    const turn = deal(1, chain);
    const openedAt = play([...flop.cards, ...turn.cards], 1500);
    expect(openedAt).toHaveLength(4);
    expect(open(flop.cards)).toBe(3);
    expect(openedAt[3]! - openedAt[2]!).toBeGreaterThanOrEqual(GAP_MS);
  });

  it("opens every card by timer when no frame ever comes, as in a hidden tab", () => {
    const { cards } = deal(3, { gapMs: GAP_MS, last: null });
    vi.advanceTimersByTime(5000);
    expect(open(cards)).toBe(3);
    expect(frames.size).toBe(0);
  });

  it("does not wait for a frame in a tab that says it is hidden", () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const { cards } = deal(3, { gapMs: GAP_MS, last: null });
    vi.advanceTimersByTime(FLY_MS + TURN_MS / 2 + 2 * GAP_MS + 2);
    expect(open(cards)).toBe(3);
    vi.restoreAllMocks();
  });

  it.each([0, 1, 2])("shows every card at once when finished after %i paints, and nothing fires afterwards", (paints) => {
    const { cards, done, turned } = deal(3, { gapMs: GAP_MS, last: null });
    for (let k = 0; k < paints; k++) {
      // Under the chain's wait for a frame, so each card moves on by its paint and not by the fallback.
      vi.advanceTimersByTime(400);
      paint();
    }
    done.forEach((finish) => finish());
    expect(open(cards)).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
    expect(frames.size).toBe(0);
    expect(turned()).toBe(paints);
  });
});
