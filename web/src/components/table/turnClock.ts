import { useEffect, useState, type CSSProperties } from "react";

/** From this much time left the clock shows in the warning color. */
export const LOW_CLOCK_MS = 5000;

/**
 * The CSS variables of a running clock: one animation as long as the whole clock, started in the past by the time already used, so it
 * needs no render while it runs. The start is fixed on the first render; give the component a new key for a new deadline.
 */
export function useTurnClock(deadlineMs: number, totalMs: number): CSSProperties {
  const [startAt] = useState(() => Math.max(-totalMs, deadlineMs - Date.now() - totalMs));
  return { "--turn-ms": `${totalMs}ms`, "--turn-at": `${startAt}ms` } as CSSProperties;
}

/** True from LOW_CLOCK_MS (or `leadMs`) before the deadline on, with one timer instead of a tick. */
export function useClockLow(deadlineMs: number, leadMs: number = LOW_CLOCK_MS): boolean {
  const [low, setLow] = useState(() => deadlineMs - Date.now() <= leadMs);
  useEffect(() => {
    const left = deadlineMs - Date.now() - leadMs;
    setLow(left <= 0);
    if (left <= 0) return;
    const timer = setTimeout(() => setLow(true), left);
    return () => clearTimeout(timer);
  }, [deadlineMs, leadMs]);
  return low;
}
