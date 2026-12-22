import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionArea } from "../../components/table/ActionArea";
import { ActionBar } from "../../components/table/ActionBar";
import { tableState } from "./fixtures";
import { bandLayout, boxesIntersect } from "./layout";
import { forceReducedMotion, setMotionMode } from "./motion";
import { isStickyNotice, useExpiringNotice } from "./notices";
import { holdMs, useHeldTable } from "./useHeldTable";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forceReducedMotion(null);
  setMotionMode("normal");
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();

function handState(handId: string, over: Partial<PublicTableState> = {}): PublicTableState {
  return tableState({ hand: { handId, stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: "0", turn: null }, ...over });
}
function resultFor(handId: string): HandResultView {
  return { handId, voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
}
const RESULT_1 = resultFor("1");

describe("hand log never overlaps the action content", () => {
  it("at the band widths of 1280, 1440 and 1920 windows (rail, rail, open drawer)", () => {
    for (const width of [1280 - 44, 1440 - 44, 1920 - 380]) {
      const b = bandLayout(width);
      expect(boxesIntersect(b.log, b.main)).toBe(false);
      expect(b.main.x + b.main.w).toBeLessThanOrEqual(width);
    }
  });
  it("falls to a one-line strip above the content when the band cannot spare the column", () => {
    for (const width of [390, 900, 1000]) {
      const b = bandLayout(width);
      expect(b.mode).toBe("strip");
      expect(boxesIntersect(b.log, b.main)).toBe(false);
    }
  });
});

describe("holding the finished hand on the felt", () => {
  it("shows the result's hand first, then the next hand; the raw state is never lost", () => {
    vi.useFakeTimers();
    forceReducedMotion(false);
    const h1 = handState("1");
    const h2 = handState("2");
    const result = resultFor("1");
    const { result: held, rerender } = renderHook(({ s }) => useHeldTable(s, null, result, () => 3000), { initialProps: { s: h1 } });
    expect(held.current.state?.hand?.handId).toBe("1");
    rerender({ s: h2 });
    act(() => void vi.advanceTimersByTime(100));
    expect(held.current.state?.hand?.handId).toBe("1");
    expect(held.current.holding).toBe(true);
    act(() => void vi.advanceTimersByTime(3000));
    expect(held.current.state?.hand?.handId).toBe("2");
    expect(held.current.holding).toBe(false);
  });

  it("applies the latest of several states that arrive during the hold", () => {
    vi.useFakeTimers();
    const result = resultFor("1");
    const { result: held, rerender } = renderHook(({ s }) => useHeldTable(s, null, result, () => 2000), { initialProps: { s: handState("1") } });
    rerender({ s: handState("2") });
    rerender({ s: handState("2", { handsPlayed: 5 }) });
    act(() => void vi.advanceTimersByTime(2000));
    expect(held.current.state?.handsPlayed).toBe(5);
  });

  it("keeps the reading time with Motion Off, then applies the next hand", () => {
    vi.useFakeTimers();
    forceReducedMotion(false);
    setMotionMode("off");
    const { result: held, rerender } = renderHook(({ s }) => useHeldTable(s, null, RESULT_1), { initialProps: { s: handState("1") } });
    rerender({ s: handState("2") });
    expect(held.current.state?.hand?.handId).toBe("1");
    act(() => void vi.advanceTimersByTime(holdMs(RESULT_1)));
    expect(held.current.state?.hand?.handId).toBe("2");
  });

  it("a click skips the hold", () => {
    vi.useFakeTimers();
    const { result: held, rerender } = renderHook(({ s }) => useHeldTable(s, null, RESULT_1, () => 5000), { initialProps: { s: handState("1") } });
    rerender({ s: handState("2") });
    expect(held.current.holding).toBe(true);
    act(() => void fireEvent.pointerDown(window));
    expect(held.current.state?.hand?.handId).toBe("2");
  });

  it("does not hold while the same hand is still being played", () => {
    const { result: held, rerender } = renderHook(({ s }) => useHeldTable(s, null, null, () => 5000), { initialProps: { s: handState("1") } });
    rerender({ s: handState("1", { handsPlayed: 2 }) });
    expect(held.current.state?.handsPlayed).toBe(2);
  });

  it("keeps the own hole cards of the held hand but never delays the raw hole", () => {
    vi.useFakeTimers();
    const h1 = { handId: "1", seat: 0, cards: [1, 2] as [number, number], salt: "0x00" as const };
    const h2 = { handId: "2", seat: 0, cards: [3, 4] as [number, number], salt: "0x00" as const };
    const { result: held, rerender } = renderHook(({ s, h }) => useHeldTable(s, h, RESULT_1, () => 3000), { initialProps: { s: handState("1"), h: h1 } });
    rerender({ s: handState("2"), h: h2 });
    expect(held.current.hole?.handId).toBe("1");
  });
});

describe("notices expire", () => {
  it("a refusal fades after 6 s and a new hand id clears it first", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ t, hand }) => useExpiringNotice(t, false, hand), { initialProps: { t: "No action is awaited." as string | null, hand: "1" as string | null } });
    expect(result.current).toBe("No action is awaited.");
    act(() => void vi.advanceTimersByTime(6100));
    expect(result.current).toBeNull();
    rerender({ t: "Another refusal", hand: "1" });
    expect(result.current).toBe("Another refusal");
    rerender({ t: "Another refusal", hand: "2" });
    expect(result.current).toBeNull();
  });
  it("a notice that needs an action stays", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useExpiringNotice("Claim a username before you sit down.", isStickyNotice("Claim a username before you sit down.", "NO_PROFILE"), "1"));
    act(() => void vi.advanceTimersByTime(60000));
    expect(result.current).toBe("Claim a username before you sit down.");
    expect(isStickyNotice("Your wallet switched to another network. Switch back to Adiri", null)).toBe(true);
    expect(isStickyNotice("Could not read the chain. Check your connection and try again.", null)).toBe(false);
    expect(isStickyNotice("No action is awaited.", "STALE")).toBe(false);
  });
});

describe("queued pre-action locks the bar", () => {
  const legal = { fold: true, check: true, call: null, raiseMin: null, raiseMax: null };
  it("the bar is pending and disabled when the queued action is sent, so a second click cannot send", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal} onAct={onAct} lockedText="Check sent (queued), waiting for the chain" />);
    expect((screen.getByTestId("act-check") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("act-fold") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("act-check"));
    fireEvent.keyDown(window, { key: "f" });
    expect(onAct).not.toHaveBeenCalled();
    expect(screen.getByTestId("act-pending").textContent).toContain("queued");
  });

  it("ActionArea locks the bar from the first render of my turn when a pre-action is queued", () => {
    const onAct = vi.fn();
    const s = tableState();
    const turn = (seat: number | null, seq: number) => ({ handId: "9", stage: "betting" as const, buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: "0", turn: seat === null ? null : { seat, seq, legal, deadlineMs: Date.now() + 30000 } });
    const { rerender } = render(<ActionArea state={{ ...s, hand: turn(1, 1) }} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    fireEvent.click(screen.getByTestId("pre-checkfold"));
    rerender(<ActionArea state={{ ...s, hand: turn(0, 2) }} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    expect(onAct).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId("act-check") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("act-check"));
    expect(onAct).toHaveBeenCalledTimes(1);
  });
});
