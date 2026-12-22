import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CountText } from "../../components/table/CountText";
import { TopBar } from "../../components/table/TopBar";
import { tableState } from "./fixtures";
import { countFrame } from "./countUp";
import { handDescription } from "./handName";
import { fitStage, LAYOUTS } from "./layout";
import { forceReducedMotion, setMotionMode } from "./motion";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  forceReducedMotion(null);
  setMotionMode("normal");
});

describe("count-up between sub-TEL amounts", () => {
  const from = 53_500_000_000_000_000n; // 0.0535
  const to = 52_500_000_000_000_000n; // 0.0525

  it("never passes through 0.00 or outside the two ends, and ends exact", () => {
    for (let i = 0; i <= 20; i++) {
      const v = countFrame(from, to, i / 20);
      expect(v <= from && v >= to).toBe(true);
      expect(v).toBeGreaterThan(0n);
    }
    expect(countFrame(from, to, 1)).toBe(to);
    expect(countFrame(from, to, 0)).toBe(from);
  });

  it("writes every frame to the final value's precision (four places here)", () => {
    const frame = countFrame(from, to, 0.5);
    expect(frame % 10n ** 14n).toBe(0n);
  });

  it("a component that changes 0.0535 to 0.0525 never shows 0.00 in between", () => {
    forceReducedMotion(false);
    setMotionMode("normal");
    let now = 0;
    const queue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => queue.push(cb));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { rerender } = render(createElement(CountText, { wei: from.toString(), "data-testid": "n" } as never));
    rerender(createElement(CountText, { wei: to.toString(), "data-testid": "n" } as never));
    const seen: string[] = [screen.getByTestId("n").textContent ?? ""];
    for (let step = 1; step <= 12; step++) {
      now = step * 60;
      act(() => queue.splice(0).forEach((cb) => cb(now)));
      seen.push(screen.getByTestId("n").textContent ?? "");
    }
    expect(seen.some((t) => t === "0.00")).toBe(false);
    for (const t of seen) expect(Number(t) <= 0.0535 && Number(t) >= 0.0525).toBe(true);
    expect(seen.at(-1)).toBe("0.0525");
    expect(screen.getByTestId("n").getAttribute("data-wei")).toBe(to.toString());
  });
});

describe("hand descriptions", () => {
  // card = suit * 13 + rank; ranks 0 = two ... 12 = ace
  const c = (rank: number, suit = 0): number => suit * 13 + rank;
  it("names each category as the prototype does", () => {
    expect(handDescription([c(11), c(11, 1), c(0, 2), c(3, 3), c(5), c(7, 1), c(9, 2)])).toBe("a pair of kings");
    expect(handDescription([c(12), c(12, 1), c(7, 2), c(7, 3), c(0), c(2, 1), c(4, 2)])).toBe("two pair, aces and nines");
    expect(handDescription([c(5), c(5, 1), c(5, 2), c(0, 3), c(2), c(9, 1), c(11, 2)])).toBe("three of a kind, sevens");
    expect(handDescription([c(7), c(6, 1), c(5, 2), c(4, 3), c(3), c(11, 1), c(0, 2)])).toBe("a straight, nine high");
    expect(handDescription([c(11), c(8), c(6), c(4), c(1), c(0, 1), c(2, 2)])).toBe("a flush, king high");
    expect(handDescription([c(8), c(8, 1), c(8, 2), c(2), c(2, 1), c(11, 3), c(0, 2)])).toBe("a full house, tens over fours");
    expect(handDescription([c(9), c(9, 1), c(9, 2), c(9, 3), c(0), c(2, 1), c(4, 2)])).toBe("four of a kind, jacks");
    expect(handDescription([c(7), c(6), c(5), c(4), c(3), c(11, 1), c(0, 2)])).toBe("a straight flush, nine high");
    expect(handDescription([c(12), c(11), c(10), c(9), c(8), c(0, 1), c(2, 2)])).toBe("a royal flush");
    expect(handDescription([c(12), c(9, 1), c(7, 2), c(5, 3), c(3), c(1, 1), c(0, 2)])).toBe("ace high");
    expect(handDescription([c(12), c(0, 1), c(1, 2), c(2, 3), c(3)])).toBe("a straight, five high");
    expect(handDescription([1, 2])).toBeNull();
  });
});

describe("fitStage", () => {
  const L = LAYOUTS.land;
  it("scales to the limiting side for 1280x1100, 1440x900 and 1920x1080", () => {
    expect(fitStage(1280, 1100, L).s).toBeCloseTo(1280 / 1440, 5);
    expect(fitStage(1440, 900, L).s).toBe(1);
    expect(fitStage(1920, 1080, L).s).toBe(1.3);
    const wide = fitStage(1920, 1080, L);
    expect(wide.x).toBeCloseTo((1920 - L.w * 1.3) / 2, 5);
    expect(wide.y).toBeCloseTo((1080 - L.h * 1.3) / 2, 5);
  });
  it("shrinks to fit a short window by its height", () => {
    expect(fitStage(1440, 500, L).s).toBeCloseTo(500 / 724, 5);
  });
  it("falls back safely when the room has no size yet", () => {
    expect(fitStage(0, 0, L)).toEqual({ s: 1, x: 0, y: 0 });
  });
});

describe("top bar between hands", () => {
  it("says Between hands and keeps hand-number at none for the runner", () => {
    render(createElement(TopBar, { tableId: 1, state: tableState(), lobby: null, seated: false, drawerOpen: true, onToggleDrawer: () => undefined, onLeave: () => undefined }));
    expect(screen.getByTestId("hand-number").textContent).toBe("none");
    expect(document.body.textContent).toContain("Between hands");
    expect(document.body.textContent).not.toContain("Hand #none");
  });
});
