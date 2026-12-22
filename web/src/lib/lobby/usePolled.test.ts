import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_TIMEOUT_MS, usePolled } from "./usePolled";

const EVERY = 5_000;
let visibility: DocumentVisibilityState = "visible";

function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}
const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("usePolled", () => {
  it("starts with the given value, loads at once and then on the interval", async () => {
    let n = 0;
    const load = vi.fn(async () => ++n);
    const { result } = renderHook(() => usePolled(load, { initial: 0, intervalMs: EVERY }));
    expect(result.current).toEqual({ value: 0, lost: false });
    await pass(0);
    expect(result.current.value).toBe(1);
    await pass(EVERY);
    expect(result.current.value).toBe(2);
  });

  it("says the connection is lost on a failure, keeps trying, and recovers", async () => {
    const load = vi.fn<() => Promise<number>>().mockRejectedValueOnce(new Error("down")).mockResolvedValue(7);
    const { result } = renderHook(() => usePolled(load, { initial: 1, intervalMs: EVERY }));
    await pass(0);
    expect(result.current).toEqual({ value: 1, lost: true });
    await pass(EVERY);
    expect(result.current).toEqual({ value: 7, lost: false });
  });

  it("counts a request that never answers as a lost connection", async () => {
    const { result } = renderHook(() => usePolled(() => new Promise<number>(() => undefined), { initial: 1, intervalMs: EVERY }));
    await pass(ANSWER_TIMEOUT_MS);
    expect(result.current.lost).toBe(true);
  });

  it("stops while the tab is hidden and loads at once when it is back", async () => {
    const load = vi.fn(async () => 1);
    renderHook(() => usePolled(load, { initial: 0, intervalMs: EVERY }));
    await pass(0);
    act(() => setVisibility("hidden"));
    await pass(10 * EVERY);
    expect(load).toHaveBeenCalledTimes(1);
    act(() => setVisibility("visible"));
    await pass(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does nothing while disabled or after the page is gone", async () => {
    const load = vi.fn(async () => 1);
    const { rerender, unmount } = renderHook(({ enabled }) => usePolled(load, { initial: 0, intervalMs: EVERY, enabled }), { initialProps: { enabled: false } });
    await pass(EVERY);
    expect(load).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await pass(0);
    unmount();
    await pass(10 * EVERY);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
