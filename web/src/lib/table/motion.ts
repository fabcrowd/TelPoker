// Port of the prototype's motion primitives (docs/design/prototype/anim.mjs): speed modes, easings, flights, flips.
// Only transform and opacity are animated. Off, and the browser's reduced-motion setting, give instant state.

export type MotionMode = "off" | "fast" | "normal" | "cinematic";

export const SPEEDS: Record<MotionMode, number> = { off: 0, fast: 0.5, normal: 1, cinematic: 1.4 };
export const EASE = { out: "cubic-bezier(0.22, 1, 0.36, 1)", inOut: "cubic-bezier(0.65, 0, 0.35, 1)" } as const;

// Timings taken from the prototype's choreography.
export const TIMES = { blindFly: 280, actionFly: 280, streetEnd: 360, streetEndStagger: 40, payoutFly: 520, payoutStagger: 50, flip: 220, arc: 36, dealFly: 240, dealStagger: 70, boardStagger: 160, cardTurn: 260, tableStagger: 120 } as const;

let mode: MotionMode = "cinematic";
let reducedOverride: boolean | null = null;

export function setMotionMode(next: MotionMode): void {
  mode = next;
}

export const motionSpeed = (): MotionMode => mode;

/** The speed multiplier: zero when motion is off or the browser asks for reduced motion. */
export function motionMult(): number {
  const reduced = reducedOverride ?? (typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  return reduced ? 0 : SPEEDS[mode];
}

/** Test hook: force the reduced-motion answer. */
export function forceReducedMotion(value: boolean | null): void {
  reducedOverride = value;
}

export const dur = (ms: number): number => ms * motionMult();

export interface Point {
  x: number;
  y: number;
}

interface FlyOptions {
  ms: number;
  delay?: number;
  arc?: number;
  ease?: string;
  scale?: number;
  rot?: number;
}

/** Moves el from `from` to where it sits now, on an optional arc. Resolves when done; resolves at once when motion is off. */
export function fly(el: HTMLElement, from: Point, to: Point, o: FlyOptions): Promise<void> {
  const ms = dur(o.ms);
  if (ms <= 0 || typeof el.animate !== "function") return Promise.resolve();
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  const scale = o.scale ?? 1;
  const rot = o.rot ?? 0;
  const start = `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${scale})`;
  const frames: Keyframe[] = o.arc
    ? [
        { transform: start, opacity: 0 },
        { transform: `translate(${dx / 2}px, ${dy / 2 - o.arc}px) rotate(${rot / 2}deg) scale(${(1 + scale) / 2})`, opacity: 1, offset: 0.5 },
        { transform: "none", opacity: 1 },
      ]
    : [{ transform: start, opacity: 0.2 }, { transform: "none", opacity: 1 }];
  const a = el.animate(frames, { duration: ms, delay: dur(o.delay ?? 0), easing: o.ease ?? EASE.out, fill: "both" });
  return a.finished.then(
    () => undefined,
    () => undefined,
  );
}

/** A card turning over: it narrows to nothing, `swap` runs at the edge, then it opens again (prototype flip). */
export async function flip(el: HTMLElement, ms: number, swap: () => void = () => undefined): Promise<void> {
  const total = dur(ms);
  if (total <= 0 || typeof el.animate !== "function") {
    swap();
    return;
  }
  const close = el.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], { duration: total / 2, easing: "ease-in", fill: "forwards" });
  await close.finished.catch(() => undefined);
  swap();
  const open = el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: total / 2, easing: "ease-out" });
  close.cancel();
  await open.finished.catch(() => undefined);
}

/** A card that has just been revealed turns over from its back (the markup already shows the face). */
export function flipIn(el: HTMLElement, ms: number, delay = 0): Promise<void> {
  const total = dur(ms);
  if (total <= 0 || typeof el.animate !== "function") return Promise.resolve();
  const a = el.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: total, delay: dur(delay), easing: "ease-out", fill: "backwards" });
  return a.finished.then(
    () => undefined,
    () => undefined,
  );
}
