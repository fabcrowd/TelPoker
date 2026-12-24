// Vibration cues for the player's turn (PLAN §3.12), shaped like `sound` in sound.ts.

const TURN_MS = 200;
const HURRY_PATTERN_MS = [90, 70, 90];

let enabled = false;

// A desktop browser has the function too, and nothing to move: only a touch device counts.
const supported = (): boolean => typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && (navigator.maxTouchPoints ?? 0) > 0;

function vibrate(pattern: number | number[]): void {
  // A hidden page cannot vibrate, and some browsers log an error for trying.
  if (!enabled || !supported() || document.visibilityState !== "visible") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // A refused buzz is only a missed cue; the turn clock is still on screen.
  }
}

export const buzz = {
  supported,
  setEnabled(on: boolean): void {
    enabled = on;
  },
  turn: (): void => vibrate(TURN_MS),
  hurry: (): void => vibrate([...HURRY_PATTERN_MS]),
};
