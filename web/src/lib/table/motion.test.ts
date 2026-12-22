import { afterEach, describe, expect, it, vi } from "vitest";
import { dur, flipIn, fly, forceReducedMotion, motionMult, setMotionMode } from "./motion";

afterEach(() => {
  forceReducedMotion(null);
  setMotionMode("normal");
});

const el = (): HTMLElement => {
  const e = document.createElement("div");
  (e as unknown as { animate: unknown }).animate = vi.fn(() => ({ finished: Promise.resolve() }));
  return e;
};

describe("motion speed modes (prototype SPEEDS)", () => {
  it("scales durations by mode", () => {
    forceReducedMotion(false);
    for (const [mode, mult] of [["off", 0], ["fast", 0.5], ["normal", 1], ["cinematic", 1.4]] as const) {
      setMotionMode(mode);
      expect(motionMult()).toBe(mult);
      expect(dur(100)).toBe(100 * mult);
    }
  });

  it("Motion Off plays no animation at all", async () => {
    forceReducedMotion(false);
    setMotionMode("off");
    const e = el();
    await fly(e, { x: 0, y: 0 }, { x: 10, y: 10 }, { ms: 300 });
    await flipIn(e, 220);
    expect(e.animate).not.toHaveBeenCalled();
  });

  it("the browser's reduced-motion setting plays no animation either, whatever the mode", async () => {
    setMotionMode("cinematic");
    forceReducedMotion(true);
    const e = el();
    await fly(e, { x: 0, y: 0 }, { x: 10, y: 10 }, { ms: 300 });
    expect(e.animate).not.toHaveBeenCalled();
  });

  it("normal mode animates a flight with the prototype's easing", async () => {
    forceReducedMotion(false);
    setMotionMode("normal");
    const e = el();
    await fly(e, { x: 0, y: 0 }, { x: 10, y: 10 }, { ms: 280, arc: 36 });
    expect(e.animate).toHaveBeenCalledTimes(1);
    expect((e.animate as ReturnType<typeof vi.fn>).mock.calls[0]?.[1]).toMatchObject({ duration: 280, fill: "both" });
  });
});
