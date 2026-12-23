"use client";

import { useEffect, useRef, useState } from "react";

/** A request without an answer for this long counts as failed, so a dead connection never leaves old numbers looking live. */
export const ANSWER_TIMEOUT_MS = 8_000;

export interface Polled<T> {
  value: T;
  /** The last try failed: `value` is from before that. */
  lost: boolean;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("No answer in time.")), ANSWER_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Loads now and then every `intervalMs` after each answer, only while the tab is visible. A new `round` loads again at once. */
export function usePolled<T>(load: () => Promise<T>, options: { initial: T; intervalMs: number; enabled?: boolean; round?: number }): Polled<T> {
  const { initial, intervalMs, enabled = true, round = 0 } = options;
  const [state, setState] = useState<Polled<T>>({ value: initial, lost: false });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!enabled) return;
    // Only the newest try may report: an answer that arrives after a hide or an unmount is dropped.
    let newest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async (): Promise<void> => {
      const id = ++newest;
      let next: ((s: Polled<T>) => Polled<T>) | null = null;
      try {
        const value = await withTimeout(loadRef.current());
        next = () => ({ value, lost: false });
      } catch {
        next = (s) => ({ ...s, lost: true });
      }
      if (id !== newest) return;
      setState(next);
      timer = setTimeout(() => void tick(), intervalMs);
    };
    const stop = (): void => {
      newest += 1;
      clearTimeout(timer);
    };
    const follow = (): void => {
      stop();
      if (document.visibilityState === "visible") void tick();
    };
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", follow);
    };
  }, [enabled, intervalMs, round]);

  return state;
}
