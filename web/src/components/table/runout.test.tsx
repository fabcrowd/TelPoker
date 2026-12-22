import { act, cleanup, renderHook } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, type ActionTracker, type LogEntry } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { sound } from "../../lib/table/sound";
import { bettingClosed } from "./runout";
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
  vi.useRealTimers();
  forceReducedMotion(null);
});

interface Props { tracker: ActionTracker; result: HandResultView | null; heroTurn: boolean }
const start: Props = { tracker: { ...emptyTracker(), batch: 1 }, result: null, heroTurn: false };
const mount = (mySeat: number | null = 0, settings = DEFAULT_SETTINGS) =>
  renderHook((p: Props) => useChoreo({ current: stage }, p.tracker, p.result, mySeat, p.heroTurn, settings, geo, 10n ** 15n), { initialProps: start });
const streets = (batch: number, last: PublicTableState, ...n: number[]): ActionTracker => ({
  ...emptyTracker(), batch, last, fresh: n.map((street): LogEntry => ({ type: "street", street, board: [] })),
});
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
  it("keeps each card face down for 700 ms, one card after the other", () => {
    const card = vi.spyOn(sound, "card");
    const { rerender } = mount();
    act(() => rerender({ ...start, tracker: streets(2, table({ street: 3 }, seatsAllIn(true, true)), 2, 3) }));
    expect(backs()).toBe(2);
    act(() => void vi.advanceTimersByTime(699));
    expect(card).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(card).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(999));
    expect(card).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(1));
    expect(card).toHaveBeenCalledTimes(2);
    act(() => void vi.advanceTimersByTime(300));
    expect(backs()).toBe(0);
  });

  it("does not wait on a normal street, or with motion off", () => {
    const { rerender } = mount();
    act(() => rerender({ ...start, tracker: streets(2, table({ street: 2 }), 2) }));
    expect(backs()).toBe(0);
    cleanup();
    const off = mount(0, { ...DEFAULT_SETTINGS, motion: "off" });
    act(() => off.rerender({ ...start, tracker: streets(2, table({ street: 2 }, seatsAllIn(true, true)), 2) }));
    expect(backs()).toBe(0);
  });

  it("ends at once for a result, for the hero's turn, and on a press on the felt", () => {
    const result: HandResultView = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
    const waiting = { ...start, tracker: streets(2, table({ street: 3 }, seatsAllIn(true, true)), 3) };
    for (const end of [
      (rerender: (p: Props) => void) => rerender({ ...waiting, result }),
      (rerender: (p: Props) => void) => rerender({ ...waiting, heroTurn: true }),
      () => void stage.dispatchEvent(new Event("pointerdown")),
    ]) {
      const { rerender } = mount();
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
