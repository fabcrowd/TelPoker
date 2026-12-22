import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { SeatView, type SeatViewProps } from "./SeatView";

const NOW = 1_700_000_000_000;
const base: SeatViewProps = {
  seatNo: 0, at: [0, 0], side: "c", seat: tableState().seats[0], isHero: false, isTurn: true, clockLow: false,
  pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: () => {}, totalMs: 30_000,
};
const drain = (): HTMLElement | null => document.querySelector<HTMLElement>(".tp-drain");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the turn ring", () => {
  it("runs one animation from the deadline and the time already used", () => {
    render(<SeatView {...base} deadlineMs={NOW + 20_000} seconds={20} />);
    expect(drain()?.style.getPropertyValue("--turn-ms")).toBe("30000ms");
    expect(drain()?.style.getPropertyValue("--turn-at")).toBe("-10000ms");
  });

  it("is left alone while the seconds count down", () => {
    const { rerender } = render(<SeatView {...base} deadlineMs={NOW + 20_000} seconds={20} />);
    const first = drain();
    vi.setSystemTime(NOW + 1000);
    rerender(<SeatView {...base} deadlineMs={NOW + 20_000} seconds={19} />);
    expect(drain()).toBe(first);
    expect(drain()?.style.getPropertyValue("--turn-at")).toBe("-10000ms");
  });

  it("restarts for a new deadline", () => {
    const { rerender } = render(<SeatView {...base} deadlineMs={NOW + 20_000} />);
    const first = drain();
    vi.setSystemTime(NOW + 5000);
    rerender(<SeatView {...base} deadlineMs={NOW + 35_000} />);
    expect(drain()).not.toBe(first);
    expect(drain()?.style.getPropertyValue("--turn-at")).toBe("0ms");
  });

  it("is empty once the deadline has passed, and gone when the turn ends", () => {
    const { rerender } = render(<SeatView {...base} deadlineMs={NOW - 5000} />);
    expect(drain()?.style.getPropertyValue("--turn-at")).toBe("-30000ms");
    rerender(<SeatView {...base} isTurn={false} deadlineMs={null} />);
    expect(drain()).toBeNull();
  });

  it("turns coral for the last five seconds without a restart", () => {
    const { rerender } = render(<SeatView {...base} deadlineMs={NOW + 20_000} />);
    const first = drain();
    rerender(<SeatView {...base} deadlineMs={NOW + 20_000} clockLow />);
    expect(drain()).toBe(first);
    expect(first?.classList.contains("low")).toBe(true);
  });
});
