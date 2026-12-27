import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVisibleHeight, VISIBLE_HEIGHT_VAR } from "./visibleHeight";

interface Viewport extends EventTarget {
  height: number;
  scale: number;
}

const value = (): string => document.documentElement.style.getPropertyValue(VISIBLE_HEIGHT_VAR);
const viewport = (height: number, scale = 1): Viewport => Object.assign(new EventTarget(), { height, scale });
const stub = (name: "innerHeight" | "visualViewport", v: unknown): void => void Object.defineProperty(window, name, { configurable: true, writable: true, value: v });

describe("useVisibleHeight", () => {
  let visual: Viewport;
  beforeEach(() => {
    vi.useFakeTimers();
    visual = viewport(724);
    stub("visualViewport", visual);
    stub("innerHeight", 844);
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
    document.documentElement.removeAttribute("style");
  });

  it("takes the visual viewport's height when the window says more", () => {
    renderHook(() => useVisibleHeight());
    expect(value()).toBe("724px");
  });

  it("takes the window's height when there is no visual viewport", () => {
    stub("visualViewport", undefined);
    renderHook(() => useVisibleHeight());
    expect(value()).toBe("844px");
  });

  it("takes the smaller window height over the visual viewport's", () => {
    stub("innerHeight", 700);
    renderHook(() => useVisibleHeight());
    expect(value()).toBe("700px");
  });

  it.each([
    ["the first frames", 50],
    ["250 ms", 250],
    ["a second", 1000],
  ])("measures again after %s, for a browser whose first height is too large and says nothing when it is right", (_, ms) => {
    stub("innerHeight", 844);
    visual.height = 844;
    renderHook(() => useVisibleHeight());
    expect(value()).toBe("844px");
    visual.height = 724;
    vi.advanceTimersByTime(ms);
    expect(value()).toBe("724px");
  });

  it.each([
    ["visibilitychange", () => document],
    ["focus", () => window],
  ])("measures on %s, when the app comes back, and again after a while", (type, target) => {
    renderHook(() => useVisibleHeight());
    vi.runAllTimers();
    visual.height = 700;
    target().dispatchEvent(new Event(type));
    expect(value()).toBe("700px");
    visual.height = 650;
    vi.advanceTimersByTime(1000);
    expect(value()).toBe("650px");
  });

  it.each([
    ["the visual viewport's resize", () => visual, "resize"],
    ["the visual viewport's scroll", () => visual, "scroll"],
    ["pageshow", () => window, "pageshow"],
    ["orientationchange", () => window, "orientationchange"],
    ["the window's resize", () => window, "resize"],
  ])("follows %s", (_, target, type) => {
    renderHook(() => useVisibleHeight());
    visual.height = 600;
    target().dispatchEvent(new Event(type));
    expect(value()).toBe("600px");
  });

  it("keeps the height while a text field has focus, and measures again after it", () => {
    renderHook(() => useVisibleHeight());
    const field = document.body.appendChild(document.createElement("input"));
    field.focus();
    visual.height = 400;
    visual.dispatchEvent(new Event("resize"));
    expect(value()).toBe("724px");
    visual.height = 700;
    field.blur();
    vi.runAllTimers();
    expect(value()).toBe("700px");
  });

  it("falls back to the stylesheet when the phone is turned under the keyboard", () => {
    renderHook(() => useVisibleHeight());
    document.body.appendChild(document.createElement("input")).focus();
    window.dispatchEvent(new Event("orientationchange"));
    expect(value()).toBe("");
  });

  it("a slider is no text field", () => {
    renderHook(() => useVisibleHeight());
    const slider = document.body.appendChild(document.createElement("input"));
    slider.type = "range";
    slider.focus();
    visual.height = 600;
    visual.dispatchEvent(new Event("resize"));
    expect(value()).toBe("600px");
  });

  it("does not shrink the page under a pinch zoom", () => {
    renderHook(() => useVisibleHeight());
    Object.assign(visual, { height: 362, scale: 2 });
    visual.dispatchEvent(new Event("resize"));
    expect(value()).toBe("724px");
  });

  it("removes the variable when the table goes", () => {
    renderHook(() => useVisibleHeight()).unmount();
    expect(value()).toBe("");
    visual.dispatchEvent(new Event("resize"));
    expect(value()).toBe("");
  });
});
