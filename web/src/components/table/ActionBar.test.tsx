import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { LegalView } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionBar, PENDING_TIMEOUT_MS } from "./ActionBar";

afterEach(cleanup);

const TEL = 10n ** 18n;
const legal = (o: Partial<LegalView>): LegalView => ({ fold: true, check: false, call: null, raiseMin: null, raiseMax: null, ...o });

describe("ActionBar", () => {
  it("shows check and raise, but no call, when nothing is owed", () => {
    render(<ActionBar legal={legal({ check: true, raiseMin: String(4n * TEL), raiseMax: String(50n * TEL) })} onAct={vi.fn()} />);
    expect(screen.getByTestId("act-fold")).toBeTruthy();
    expect(screen.getByTestId("act-check")).toBeTruthy();
    expect(screen.queryByTestId("act-call")).toBeNull();
    expect(screen.getByTestId("act-raise")).toBeTruthy();
  });

  it("shows the call amount and hides raise when raising is not allowed", () => {
    render(<ActionBar legal={legal({ call: String(3n * TEL) })} onAct={vi.fn()} />);
    expect(screen.getByTestId("act-call").textContent).toContain("3.00");
    expect(screen.queryByTestId("act-check")).toBeNull();
    expect(screen.queryByTestId("act-raise")).toBeNull();
  });

  it("sends the raise only inside the legal bounds", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal({ call: String(2n * TEL), raiseMin: String(4n * TEL), raiseMax: String(50n * TEL) })} onAct={onAct} />);
    const input = screen.getByTestId("act-raise-amount");
    for (const bad of ["3", "51", "", "-5", "abc"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.click(screen.getByTestId("act-raise"));
      expect(screen.getByTestId("act-error")).toBeTruthy();
    }
    expect(onAct).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "10.5" } });
    fireEvent.click(screen.getByTestId("act-raise"));
    expect(onAct).toHaveBeenCalledWith(3, 10n * TEL + TEL / 2n);
  });

  it("sends fold, check and call without an amount, one per turn", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={legal({ call: String(TEL) })} onAct={onAct} />);
    fireEvent.click(screen.getByTestId("act-fold"));
    cleanup();
    render(<ActionBar legal={legal({ check: true })} onAct={onAct} />);
    fireEvent.click(screen.getByTestId("act-check"));
    expect(onAct.mock.calls).toEqual([[0, 0n], [1, 0n]]);
  });
});

describe("ActionBar pending state", () => {
  const callLegal = legal({ call: String(3n * TEL), raiseMin: String(6n * TEL), raiseMax: String(50n * TEL) });

  it("shows what was sent at once and blocks a second send", () => {
    const onAct = vi.fn();
    render(<ActionBar legal={callLegal} onAct={onAct} />);
    fireEvent.click(screen.getByTestId("act-call"));
    expect(screen.getByTestId("act-pending").textContent).toContain("Call 3.00 sent, waiting for the chain");
    expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("true");
    for (const id of ["act-fold", "act-call", "act-raise"]) expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("act-call"));
    fireEvent.keyDown(window, { key: "f" });
    expect(onAct).toHaveBeenCalledTimes(1);
  });

  it("clears and re-enables when the server answers with a refusal", () => {
    const onAct = vi.fn();
    const { rerender } = render(<ActionBar legal={callLegal} onAct={onAct} refusal={null} />);
    fireEvent.click(screen.getByTestId("act-fold"));
    expect(screen.getByTestId("act-pending")).toBeTruthy();
    rerender(<ActionBar legal={callLegal} onAct={onAct} refusal="Not your turn." />);
    expect(screen.queryByTestId("act-pending")).toBeNull();
    expect((screen.getByTestId("act-fold") as HTMLButtonElement).disabled).toBe(false);
  });

  it("ignores a refusal that was already showing before the click", () => {
    render(<ActionBar legal={callLegal} onAct={vi.fn()} refusal="old" />);
    fireEvent.click(screen.getByTestId("act-fold"));
    expect(screen.getByTestId("act-pending")).toBeTruthy();
  });

  it("clears when the next turn state replaces the bar (it is keyed by the turn seq)", () => {
    const { rerender } = render(<ActionBar key="7:1" legal={callLegal} onAct={vi.fn()} />);
    fireEvent.click(screen.getByTestId("act-fold"));
    rerender(<ActionBar key="7:2" legal={callLegal} onAct={vi.fn()} />);
    expect(screen.queryByTestId("act-pending")).toBeNull();
    expect((screen.getByTestId("act-fold") as HTMLButtonElement).disabled).toBe(false);
  });

  it("says so, and re-enables, when the chain has not moved after the timeout", () => {
    vi.useFakeTimers();
    try {
      render(<ActionBar legal={callLegal} onAct={vi.fn()} />);
      fireEvent.click(screen.getByTestId("act-fold"));
      act(() => void vi.advanceTimersByTime(PENDING_TIMEOUT_MS + 10));
      expect(screen.getByTestId("act-pending").textContent).toBe("Fold sent; the chain has not confirmed it yet.");
      expect((screen.getByTestId("act-fold") as HTMLButtonElement).disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns to normal at once when the action handler rejects, instead of waiting for the pending timeout", async () => {
    const onAct = vi.fn(() => Promise.reject(new Error("signing failed")));
    render(<ActionBar legal={legal({ check: true })} onAct={onAct} />);
    fireEvent.click(screen.getByTestId("act-check"));
    await vi.waitFor(() => expect((screen.getByTestId("act-check") as HTMLButtonElement).disabled).toBe(false));
  });
});
