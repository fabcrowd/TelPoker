import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, parseSettings, useTableSettings } from "./settings";

const KEY = "tp-table-settings";
const stored = (): unknown => JSON.parse(localStorage.getItem(KEY) ?? "null");
const put = (patch: object): void => localStorage.setItem(KEY, JSON.stringify({ ...DEFAULT_SETTINGS, ...patch }));
const fromOtherTab = (key: string | null): void => void act(() => void window.dispatchEvent(new StorageEvent("storage", { key, newValue: key === null ? null : localStorage.getItem(key) })));
const block = (method: "getItem" | "setItem"): void =>
  void vi.spyOn(Storage.prototype, method).mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });

describe("useTableSettings", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("follows a change made in another tab", () => {
    put({ autoTopUp: true });
    const { result } = renderHook(() => useTableSettings());
    put({ autoTopUp: false });
    fromOtherTab(KEY);
    expect(result.current.settings.autoTopUp).toBe(false);
  });

  it("goes back to the defaults when another tab clears storage", () => {
    put({ autoTopUp: true });
    const { result } = renderHook(() => useTableSettings());
    localStorage.clear();
    fromOtherTab(null);
    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
  });

  it("applies a change to what storage holds now, not to what the tab read", () => {
    put({ autoTopUp: true });
    const { result } = renderHook(() => useTableSettings());
    put({ autoTopUp: false });
    act(() => result.current.update({ felt: "blue" }));
    expect(stored()).toMatchObject({ felt: "blue", autoTopUp: false });
    expect(result.current.settings).toMatchObject({ felt: "blue", autoTopUp: false });
  });

  it("ignores another key", () => {
    put({ autoTopUp: true });
    const { result } = renderHook(() => useTableSettings());
    put({ autoTopUp: false });
    localStorage.setItem("other", "1");
    fromOtherTab("other");
    expect(result.current.settings.autoTopUp).toBe(true);
  });

  it("stops listening when it unmounts", () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    renderHook(() => useTableSettings()).unmount();
    const listener = added.mock.calls.find(([type]) => type === "storage")?.[1];
    expect(listener).toBeDefined();
    expect(removed).toHaveBeenCalledWith("storage", listener);
  });

  it("works for the life of the page when the browser blocks storage", () => {
    block("getItem");
    block("setItem");
    const { result } = renderHook(() => useTableSettings());
    expect(result.current.settings).toEqual(DEFAULT_SETTINGS);
    act(() => result.current.update({ felt: "blue" }));
    act(() => result.current.update({ muted: true }));
    expect(result.current.settings).toMatchObject({ felt: "blue", muted: true });
  });

  it("keeps changes that storage refused to take", () => {
    put({});
    block("setItem");
    const { result } = renderHook(() => useTableSettings());
    act(() => result.current.update({ felt: "blue" }));
    act(() => result.current.update({ muted: true }));
    expect(result.current.settings).toMatchObject({ felt: "blue", muted: true });
  });
});

describe("parseSettings", () => {
  it("keeps sound off by default and accepts the prototype's four speeds", () => {
    expect(DEFAULT_SETTINGS.sound).toBe(false);
    for (const motion of ["off", "fast", "normal", "cinematic"]) expect(parseSettings(JSON.stringify({ motion })).motion).toBe(motion);
    expect(DEFAULT_SETTINGS.motion).toBe("cinematic");
    expect(parseSettings(null).motion).toBe("cinematic");
    expect(parseSettings(JSON.stringify({ sound: true })).motion).toBe("cinematic");
    expect(parseSettings(JSON.stringify({ motion: "weird", sound: "yes" }))).toMatchObject({ motion: "cinematic", sound: false });
    expect(parseSettings(JSON.stringify({ sound: true })).sound).toBe(true);
  });

  it("shows amounts in TEL unless big blinds were stored", () => {
    expect(DEFAULT_SETTINGS.units).toBe("tel");
    expect(parseSettings(JSON.stringify({ units: "bb" })).units).toBe("bb");
    expect(parseSettings(JSON.stringify({ units: "usd" })).units).toBe("tel");
    expect(parseSettings(JSON.stringify({ felt: "blue" })).units).toBe("tel");
  });

  it("tops up by itself only when exactly true was stored", () => {
    expect(DEFAULT_SETTINGS.autoTopUp).toBe(false);
    expect(parseSettings(JSON.stringify({ autoTopUp: true })).autoTopUp).toBe(true);
    for (const autoTopUp of ["true", 1, "on", null, {}]) expect(parseSettings(JSON.stringify({ autoTopUp })).autoTopUp).toBe(false);
    expect(parseSettings("not json").autoTopUp).toBe(false);
  });

  it("vibrates on my turn unless it was switched off", () => {
    expect(DEFAULT_SETTINGS.vibrate).toBe(true);
    expect(parseSettings(JSON.stringify({ felt: "blue" })).vibrate).toBe(true);
    expect(parseSettings(JSON.stringify({ vibrate: false })).vibrate).toBe(false);
  });

  it("keeps the screen on while seated unless it was switched off", () => {
    expect(DEFAULT_SETTINGS.keepAwake).toBe(true);
    expect(parseSettings(JSON.stringify({ felt: "blue" })).keepAwake).toBe(true);
    expect(parseSettings(JSON.stringify({ keepAwake: false })).keepAwake).toBe(false);
  });

  it("explains my options unless that was switched off, also for a value stored before the field existed", () => {
    expect(DEFAULT_SETTINGS.explainOptions).toBe(true);
    expect(parseSettings(JSON.stringify({ felt: "blue" })).explainOptions).toBe(true);
    expect(parseSettings(JSON.stringify({ explainOptions: false })).explainOptions).toBe(false);
  });

  it("asks about my cards after a hand unless a choice was stored", () => {
    expect(DEFAULT_SETTINGS.afterHand).toBe("ask");
    for (const afterHand of ["ask", "muck", "show"]) expect(parseSettings(JSON.stringify({ afterHand })).afterHand).toBe(afterHand);
    expect(parseSettings(JSON.stringify({ afterHand: "maybe" })).afterHand).toBe("ask");
  });
});
