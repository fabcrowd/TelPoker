"use client";

import { useEffect, useReducer, type ReactNode } from "react";

export interface TickerProps {
  everyMs: number;
  /** False while nothing inside counts down: no timer runs then. */
  active?: boolean;
  children: (nowMs: number) => ReactNode;
}

/** Owns a clock tick, so only what is inside it re-renders on the tick and never the page around it. */
export function Ticker({ everyMs, active = true, children }: TickerProps) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(tick, everyMs);
    return () => clearInterval(timer);
  }, [everyMs, active]);
  return children(Date.now());
}
