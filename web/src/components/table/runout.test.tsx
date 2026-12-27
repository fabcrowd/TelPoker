import { act, cleanup, renderHook } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, type ActionTracker } from "../../lib/table/actionLog";
import { buzz } from "../../lib/table/buzz";
import { tableState } from "../../lib/table/fixtures";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { DEFAULT_SETTINGS, type TableSettings } from "../../lib/table/settings";
import { sound } from "../../lib/table/sound";
import { bettingClosed, runoutPlan } from "../../lib/table/runout";
import { useChoreo } from "./useChoreo";

const NOW = 1_700_000_000_000;
const geo = { seat: (n: number) => [n === 1 ? 144 : 1296, 300] as const, bet: () => [720, 300] as const, pot: [720, 200] as const, deck: [556, 222] as const };
const turnOf = (seat: number, deadlineMs: number) => ({ seat, seq: 1, legal: { fold: true, check: true, call: null, raiseMin: null, raiseMax: null }, deadlineMs });
const seatsAllIn = (...allIn: boolean[]) => tableState().seats.map((s, i) => ({ ...s, allIn: allIn[i] === true }));
const table = (over: Partial<NonNullable<PublicTableState["hand"]>>, seats = tableState().seats): PublicTableState =>
  tableState({ seats, hand: { handId: "4", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null, ...over } });

let board: HTMLElement;
let stage: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  // A browser that paints at once: the board's cards wait for a paint between them (dealCard.test.ts covers slow ones).
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    run(Date.now());
    return 0;
  });
  forceReducedMotion(false);
  setMotionMode("normal");
  stage = document.createElement("div");
  board = document.createElement("div");
  board.dataset.testid = "board";
  board.innerHTML = '<span class="tp-card" id="c0"></span>'.repeat(5);
  stage.append(board);
  document.body.append(stage);
});
afterEach(() => {
  cleanup();
  stage.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  forceReducedMotion(null);
});

interface Props { tracker: ActionTracker; result: HandResultView | null; heroTurn: boolean }
const start: Props = { tracker: { ...emptyTracker(), batch: 1 }, result: null, heroTurn: false };
const from = (cards: number): Props => ({ ...start, tracker: boardOf(1, cards) });
const NORMAL: TableSettings = { ...DEFAULT_SETTINGS, motion: "normal" };
const mount = (mySeat: number | null = 0, settings = NORMAL, initialProps = start) =>
  renderHook((p: Props) => useChoreo({ current: stage }, p.tracker, p.result, mySeat, p.heroTurn, settings, geo, 10n ** 15n), { initialProps });
const BOARD = [1, 2, 3, 4, 5];
/** A tracker whose last state has `cards` board cards; `closed` makes both seats all in, and `holes` tables their hands. */
const boardOf = (batch: number, cards: number, closed = true, holes = false): ActionTracker => {
  const seats = seatsAllIn(closed, closed).map((s) => (holes ? { ...s, hole: [10 + s.seat, 20 + s.seat] as [number, number] } : s));
  return { ...emptyTracker(), batch, last: table({ street: cards < 3 ? 0 : cards - 2, board: BOARD.slice(0, cards) }, seats) };
};
const backs = (): number => stage.querySelectorAll(".tp-sweat-card").length;

describe("when no more betting is possible", () => {
  it("needs an all-in and at most one live player with chips", () => {
    expect(bettingClosed(table({}, seatsAllIn(true, true)))).toBe(true);
    expect(bettingClosed(table({}, seatsAllIn(true, false)))).toBe(true);
    expect(bettingClosed(table({}, seatsAllIn(false, false)))).toBe(false);
    expect(bettingClosed(table({ turn: turnOf(1, NOW) }, seatsAllIn(true, false)))).toBe(false);
    expect(bettingClosed(tableState())).toBe(false);
  });
});

describe("the all-in run-out", () => {
  it("turns each card by itself: 700 ms face down, one street after the other, from before the flop", () => {
    const card = vi.spyOn(sound, "card");
    const { rerender } = mount(0, NORMAL, from(0));
    act(() => rerender({ ...start, tracker: boardOf(2, 5) }));
    expect(backs()).toBe(5);
    // The flop at 700, 860 and 1020; the turn 700 after the last flop card has turned (1280); the river after that.
    for (const [ms, turned] of [[699, 0], [1, 1], [159, 1], [1, 2], [160, 3], [959, 3], [1, 4], [959, 4], [1, 5]] as const) {
      act(() => void vi.advanceTimersByTime(ms));
      expect(card, `after ${ms} more ms`).toHaveBeenCalledTimes(turned);
    }
    act(() => void vi.advanceTimersByTime(130));
    expect(backs()).toBe(0);
  });

  it("turns the tabled hands before the first card", () => {
    const { cards, totalMs } = runoutPlan(3, 5, 2);
    expect(cards).toEqual([{ index: 3, turnAt: 1700 }, { index: 4, turnAt: 2660 }]);
    expect(totalMs).toBe(2920);
    expect(runoutPlan(3, 5, 0).cards[0]?.turnAt).toBe(700);
    setMotionMode("off");
    expect(runoutPlan(0, 5, 2).totalMs).toBe(0);
  });

  it("does not wait on a normal street, but still turns every card by itself", () => {
    const card = vi.spyOn(sound, "card");
    const { rerender } = mount(0, NORMAL, { ...start, tracker: boardOf(1, 0, false) });
    act(() => rerender({ ...start, tracker: boardOf(2, 3, false), heroTurn: true }));
    expect(backs()).toBe(3);
    act(() => void vi.advanceTimersByTime(240));
    expect(card).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(160));
    expect(card).toHaveBeenCalledTimes(2);
    act(() => void vi.advanceTimersByTime(290));
    expect(card).toHaveBeenCalledTimes(3);
    expect(backs()).toBe(0);
  });

  it("covers nothing with motion off, and nothing that lay there when the page loaded", () => {
    const off = mount(0, { ...DEFAULT_SETTINGS, motion: "off" }, from(0));
    act(() => off.rerender({ ...start, tracker: boardOf(2, 5) }));
    expect(backs()).toBe(0);
    cleanup();
    mount(0, NORMAL, from(5));
    expect(backs()).toBe(0);
  });

  it("ends at once for a result, for the hero's turn, and on a press on the felt", () => {
    const result: HandResultView = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
    const waiting = { ...start, tracker: boardOf(2, 5) };
    for (const end of [
      (rerender: (p: Props) => void) => rerender({ ...waiting, result }),
      (rerender: (p: Props) => void) => rerender({ ...waiting, heroTurn: true }),
      () => void stage.dispatchEvent(new Event("pointerdown")),
    ]) {
      const { rerender } = mount(0, NORMAL, from(4));
      act(() => rerender(waiting));
      expect(backs()).toBe(1);
      act(() => end(rerender));
      expect(backs()).toBe(0);
      cleanup();
    }
  });
});

describe("the hero's last five seconds", () => {
  const onTurn = (seat: number, deadline: number): Props => ({ ...start, tracker: { ...emptyTracker(), batch: 2, last: table({ turn: turnOf(seat, deadline) }) }, heroTurn: seat === 0 });

  it("ticks once a second, five times", () => {
    const tick = vi.spyOn(sound, "tick");
    const { rerender } = mount();
    act(() => rerender(onTurn(0, NOW + 20_000)));
    act(() => void vi.advanceTimersByTime(14_999));
    expect(tick).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(tick).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(tick).toHaveBeenCalledTimes(5);
  });

  it("stops when the turn ends and never ticks for another seat", () => {
    const tick = vi.spyOn(sound, "tick");
    const { rerender } = mount();
    act(() => rerender(onTurn(0, NOW + 6000)));
    act(() => void vi.advanceTimersByTime(1000));
    expect(tick).toHaveBeenCalledTimes(1);
    act(() => rerender(onTurn(1, NOW + 6000)));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(tick).toHaveBeenCalledTimes(1);
  });
});

describe("the phone buzzes for the hero's turn", () => {
  const onTurn = (deadline: number): Props => ({ ...start, tracker: { ...emptyTracker(), batch: 2, last: table({ turn: turnOf(0, deadline) }) }, heroTurn: true });

  it("once when the turn starts, and again with five seconds left", () => {
    const turn = vi.spyOn(buzz, "turn");
    const hurry = vi.spyOn(buzz, "hurry");
    const { rerender } = mount();
    act(() => rerender(onTurn(NOW + 20_000)));
    act(() => rerender(onTurn(NOW + 20_000)));
    expect(turn).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(14_999));
    expect(hurry).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(hurry).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(10_000));
    expect(hurry).toHaveBeenCalledTimes(1);
  });

  it("follows the setting", () => {
    const on = vi.spyOn(buzz, "setEnabled");
    mount(0, { ...DEFAULT_SETTINGS, vibrate: false });
    expect(on).toHaveBeenLastCalledWith(false);
    mount(0, DEFAULT_SETTINGS);
    expect(on).toHaveBeenLastCalledWith(true);
  });
});

describe("sound from the seat it belongs to", () => {
  it("pans by the seat's place, with the hero in the centre", () => {
    const check = vi.spyOn(sound, "check");
    const { rerender } = mount(0);
    const checks = (batch: number, seat: number): ActionTracker => ({ ...emptyTracker(), batch, fresh: [{ type: "action", seat, username: "a", tag: { kind: "check", text: "Check" } }] });
    act(() => rerender({ ...start, tracker: checks(2, 1) }));
    act(() => rerender({ ...start, tracker: checks(3, 2) }));
    act(() => rerender({ ...start, tracker: checks(4, 0) }));
    expect(check.mock.calls).toEqual([[-0.8], [0.8], [0]]);
  });

  it("is off while muted", () => {
    const on = vi.spyOn(sound, "setEnabled");
    mount(0, { ...DEFAULT_SETTINGS, sound: true, muted: true });
    expect(on).toHaveBeenLastCalledWith(false);
    mount(0, { ...DEFAULT_SETTINGS, sound: true });
    expect(on).toHaveBeenLastCalledWith(true);
  });
});
