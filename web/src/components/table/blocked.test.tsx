import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LegalView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { ActionBar } from "./ActionBar";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const TWO = (2n * 10n ** 18n).toString();
const legal: LegalView = { fold: true, check: false, call: TWO, raiseMin: TWO, raiseMax: (10n ** 20n).toString() };
const RECONNECTING = "Reconnecting to the table...";
const button = (id: string): HTMLButtonElement => screen.getByTestId(id) as HTMLButtonElement;

describe("a bar the table cannot hear", () => {
  it("disables the three buttons, ignores the hotkeys and says why", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal} onAct={onAct} blocked={RECONNECTING} />);
    for (const id of ["act-fold", "act-call", "act-raise"]) expect(button(id).disabled).toBe(true);
    for (const key of ["f", "c", "r"]) fireEvent.keyDown(window, { key });
    expect(onAct).not.toHaveBeenCalled();
    const line = screen.getByTestId("act-blocked");
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toBe(RECONNECTING);
  });

  it("ends a pending press when it can hear again, says so, and takes a new press", () => {
    const onAct = vi.fn();
    const { rerender } = render(<ActionBar legal={legal} onAct={onAct} />);
    fireEvent.click(button("act-call"));
    rerender(<ActionBar legal={legal} onAct={onAct} blocked={RECONNECTING} />);
    rerender(<ActionBar legal={legal} onAct={onAct} />);
    expect(screen.queryByTestId("act-pending")).toBeNull();
    expect(button("act-call").disabled).toBe(false);
    expect(screen.getByTestId("act-note").textContent).toBe("The connection dropped. Press again if your action does not show.");
    fireEvent.click(button("act-call"));
    expect(onAct).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("act-note")).toBeNull();
  });

  it("asks its question over the note about the dropped connection", () => {
    const free: LegalView = { ...legal, call: null, check: true };
    const onAct = vi.fn();
    const { rerender } = render(<ActionBar legal={free} onAct={onAct} />);
    fireEvent.click(button("act-check"));
    rerender(<ActionBar legal={free} onAct={onAct} blocked={RECONNECTING} />);
    rerender(<ActionBar legal={free} onAct={onAct} />);
    expect(screen.getByTestId("act-note")).toBeTruthy();
    fireEvent.click(button("act-fold"));
    expect(screen.getByRole("status").textContent).toBe("Checking is free.");
  });
});

const spot = (seat: number, seq: number): PublicTableState => ({
  ...tableState(),
  hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: TWO, betToMatch: TWO, turn: { seat, seq, legal: { fold: true, check: false, call: TWO, raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 90_000 } },
});

describe("a queued pre-action whose turn arrives while the table cannot hear", () => {
  it("is sent once, only when it can hear again", async () => {
    const onAct = vi.fn(async () => true);
    const mine = spot(0, 2);
    const at = (state: PublicTableState, blocked: string | null) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" blocked={blocked} onAct={onAct} />;
    const { rerender } = render(at(spot(1, 1), null));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(at(mine, RECONNECTING));
    await act(async () => undefined);
    expect(onAct).not.toHaveBeenCalled();
    expect(screen.getByTestId("act-blocked").textContent).toBe(RECONNECTING);
    rerender(at(mine, null));
    await act(async () => undefined);
    expect(onAct).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("true");
    // Nothing was sent before the connection came back, so there is nothing to press again.
    expect(screen.queryByTestId("act-note")).toBeNull();
    rerender(at(mine, null));
    await act(async () => undefined);
    expect(onAct).toHaveBeenCalledTimes(1);
  });

  it("unlocks the bar when the connection dropped after the queued send", async () => {
    const onAct = vi.fn(async () => true);
    const mine = spot(0, 2);
    const at = (state: PublicTableState, blocked: string | null) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" blocked={blocked} onAct={onAct} />;
    const { rerender } = render(at(spot(1, 1), null));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(at(mine, null));
    await act(async () => undefined);
    rerender(at(mine, RECONNECTING));
    rerender(at(mine, null));
    expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("false");
    expect(onAct).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("act-note").textContent).toBe("The connection dropped. Press again if your action does not show.");
  });
});
