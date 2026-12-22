import { useEffect, useState } from "react";

const TICK_MS = 250;

/** The wall clock for one small component: it ticks by itself while `running`, and is never behind the parent's `nowMs`. */
export function useLocalNow(nowMs: number, running: boolean): number {
  const [now, setNow] = useState(nowMs);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [running]);
  return Math.max(nowMs, now);
}
