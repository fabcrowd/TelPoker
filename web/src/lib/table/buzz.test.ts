import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buzz } from "./buzz";

const original = Object.getOwnPropertyDescriptor(navigator, "vibrate");
const define = (value: unknown): void => void Object.defineProperty(navigator, "vibrate", { configurable: true, value });
const touch = (points: number): void => void Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: points });

describe("buzz", () => {
  let vibrate = vi.fn((_pattern: number | number[]) => true);

  beforeEach(() => {
    vibrate = vi.fn((_pattern: number | number[]) => true);
    define(vibrate);
    touch(5);
    buzz.setEnabled(true);
  });
  afterEach(() => {
    buzz.setEnabled(false);
    vi.restoreAllMocks();
    if (original) Object.defineProperty(navigator, "vibrate", original);
    else Reflect.deleteProperty(navigator, "vibrate");
    Reflect.deleteProperty(navigator, "maxTouchPoints");
  });

  it("buzzes once for the turn and in a pattern when time is nearly up", () => {
    buzz.turn();
    expect(vibrate).toHaveBeenLastCalledWith(200);
    buzz.hurry();
    expect(vibrate).toHaveBeenLastCalledWith([90, 70, 90]);
  });

  it("stays still while switched off", () => {
    buzz.setEnabled(false);
    buzz.turn();
    buzz.hurry();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("stays still on a hidden page", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    buzz.turn();
    buzz.hurry();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("ignores a browser that refuses", () => {
    const refused = vi.fn(() => {
      throw new Error("blocked");
    });
    define(refused);
    expect(() => buzz.turn()).not.toThrow();
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("is not for a device without touch, where the browser has the function and nothing moves", () => {
    touch(0);
    expect(buzz.supported()).toBe(false);
    buzz.turn();
    expect(vibrate).not.toHaveBeenCalled();
  });

  it("says whether the browser can vibrate", () => {
    expect(buzz.supported()).toBe(true);
    define(undefined);
    expect(buzz.supported()).toBe(false);
    expect(() => buzz.turn()).not.toThrow();
  });
});
