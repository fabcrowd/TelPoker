import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { sound } from "../../lib/table/sound";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { ActionArea } from "./ActionArea";
import { SeatView, type SeatViewProps } from "./SeatView";
import { Stage } from "./Stage";

const NOW = 1_700_000_000_000;
const TWO = (2n * 10n ** 18n).toString();
const RECEIVED = "Action received, waiting for the chain";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const spot = (seat: number, seq: number, received = false, leftMs = 20_000): PublicTableState => ({
  ...tableState(),
  hand: {
    handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: TWO, betToMatch: TWO,
    turn: { seat, seq, legal: { fold: true, check: false, call: TWO, raiseMin: null, raiseMax: null }, deadlineMs: NOW + leftMs, ...(received ? { received: true as const } : {}) },
  },
});

const base: SeatViewProps = {
  seatNo: 0, at: [0, 0], side: "c", seat: tableState().seats[0], isHero: false, isTurn: true, clockLow: false,
  pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: () => {}, totalMs: 30_000,
  deadlineMs: NOW + 3_000, seconds: 3,
};

describe("the seat whose action arrived", () => {
  it("shows Acted and no countdown at my own seat", () => {
    render(<SeatView {...base} isHero received clockLow />);
    const turn = screen.getByTestId("hero-turn");
    expect(turn.textContent).toBe("Acted");
    expect(turn.getAttribute("data-received")).toBe("true");
    expect(screen.queryByTestId("hero-clock")).toBeNull();
    expect(document.querySelector(".tp-drain")).toBeNull();
  });

  it("stops the ring of another seat and shows a mark as narrow as the seconds in their place", () => {
    const { rerender } = render(<SeatView {...base} />);
    expect(document.querySelector(".tp-drain")).not.toBeNull();
    rerender(<SeatView {...base} received clockLow />);
    expect(document.querySelector(".tp-drain")).toBeNull();
    expect(document.querySelector(".ring .low")).toBeNull();
    const count = screen.getByTestId("seat-0-seconds");
    expect(count.textContent).toBe("✓");
    expect(count.getAttribute("data-received")).toBe("true");
    expect(count.className).not.toMatch(/countLow/);
  });
});

const stage = (state: PublicTableState, mySeat: number | null) => (
  <Stage state={state} mySeat={mySeat} hole={null} commitment={null} result={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={NOW} onSit={() => {}} />
);

describe("the stage", () => {
  it("passes the arrival to the acting seat only", () => {
    render(stage(spot(1, 1, true), 0));
    expect(screen.getByTestId("seat-1-seconds").textContent).toBe("✓");
    expect(screen.queryByTestId("seat-0-seconds")).toBeNull();
    expect(document.querySelector(".tp-drain")).toBeNull();
  });

  it("drops the low-clock ticks of my turn once my action arrived", () => {
    const tick = vi.spyOn(sound, "tick").mockImplementation(() => undefined);
    vi.spyOn(sound, "turn").mockImplementation(() => undefined);
    const tracked = (state: PublicTableState) => (
      <Stage state={state} mySeat={0} hole={null} commitment={null} result={null} canSit={false} settings={DEFAULT_SETTINGS} layoutName="land" nowMs={NOW} onSit={() => {}} tracker={{ ...emptyTrackerAt(state) }} />
    );
    const { rerender } = render(tracked(spot(0, 1, false, 8_000)));
    rerender(tracked(spot(0, 1, true, 8_000)));
    act(() => void vi.advanceTimersByTime(8_000));
    expect(tick).not.toHaveBeenCalled();
  });
});

const emptyTrackerAt = (state: PublicTableState) => ({ ...emptyTracker(), last: state });

const area = (state: PublicTableState, onAct: () => Promise<boolean>) => <ActionArea state={state} mySeat={0} nowMs={NOW} hint="" onAct={onAct} />;
const button = (id: string): HTMLButtonElement => screen.getByTestId(id) as HTMLButtonElement;

describe("the action band once the action arrived", () => {
  it("stops the clock bar and the time left", () => {
    const onAct = vi.fn(async () => true);
    const { rerender } = render(area(spot(0, 1), onAct));
    expect(screen.queryByTestId("clock-bar")).not.toBeNull();
    expect(screen.getByTestId("turn-indicator").textContent).toContain("20s left");
    rerender(area(spot(0, 1, true), onAct));
    expect(screen.queryByTestId("clock-bar")).toBeNull();
    expect(screen.getByTestId("turn-indicator").textContent).toBe("alice to act (you)");
  });

  it("locks the buttons and hotkeys with its own text when this page did not press", () => {
    const onAct = vi.fn(async () => true);
    render(area(spot(0, 1, true), onAct));
    expect(screen.getByTestId("act-pending").textContent).toBe(RECEIVED);
    expect(button("act-fold").disabled).toBe(true);
    expect(button("act-call").disabled).toBe(true);
    fireEvent.keyDown(window, { key: "c" });
    fireEvent.keyDown(window, { key: "f" });
    expect(onAct).not.toHaveBeenCalled();
  });

  it("keeps the sent text of the page that pressed", async () => {
    const onAct = vi.fn(async () => true);
    const { rerender } = render(area(spot(0, 1), onAct));
    fireEvent.click(button("act-fold"));
    await act(async () => undefined);
    rerender(area(spot(0, 1, true), onAct));
    expect(screen.getByTestId("act-pending").textContent).toBe("Fold sent, waiting for the chain");
  });

  it("does not send a queued action for a turn that already arrived, nor keep it for the next one", async () => {
    const onAct = vi.fn(async () => true);
    const { rerender } = render(area(spot(1, 1), onAct));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(area(spot(0, 2, true), onAct));
    await act(async () => undefined);
    expect(onAct).not.toHaveBeenCalled();
    expect(screen.getByTestId("act-pending").textContent).toBe(RECEIVED);
    rerender(area(spot(1, 3), onAct));
    rerender(area(spot(0, 4), onAct));
    await act(async () => undefined);
    expect(onAct).not.toHaveBeenCalled();
  });
});
