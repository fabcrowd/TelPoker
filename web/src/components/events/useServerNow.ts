"use client";

import { useEffect, useState } from "react";
import { serverNow, syncClock } from "../../lib/events/clock";

const TICK_MS = 250;
/** The answer moves twice a second, so a countdown turns over within half a second of its time. */
const STEP_MS = 500;

/** The server's time, ticking while `active`; null before the first tick (also on the server's render). */
export function useServerNow(active: boolean): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return;
    const tick = (): void => setNow(Math.floor(serverNow() / STEP_MS) * STEP_MS);
    // A page that comes back from the background is right again at once: its timers may have been asleep and its clock changed.
    const look = (): void => {
      if (document.visibilityState !== "visible") return;
      tick();
      void syncClock().then(tick);
    };
    look();
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [active]);
  return active ? now : null;
}
