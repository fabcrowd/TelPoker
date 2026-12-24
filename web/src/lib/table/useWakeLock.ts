"use client";

import { useEffect } from "react";

export const wakeLockSupported = (): boolean => typeof navigator !== "undefined" && "wakeLock" in navigator;

// A release that fails leaves nothing to do: the browser drops the lock with the page.
const release = (lock: WakeLockSentinel): void => void lock.release().catch(() => undefined);

/** Asks the browser to keep the screen on while active: a locked phone goes offline and loses its seat. */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || !wakeLockSupported()) return;
    let stopped = false;
    let requesting = false;
    // The page came back while a request was pending: its outcome may be stale, so one more is made after it.
    let askAgain = false;
    let lock: WakeLockSentinel | null = null;
    const request = async (): Promise<void> => {
      if (requesting) askAgain = true;
      if (requesting || document.visibilityState !== "visible" || (lock !== null && !lock.released)) return;
      requesting = true;
      askAgain = false;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (stopped) release(next);
        else lock = next;
      } catch {
        // The browser may refuse; the next return to the page asks again.
      } finally {
        requesting = false;
      }
      if (askAgain && !stopped) void request();
    };
    // The browser releases the lock when the page is hidden.
    const onVisibility = (): void => void request();
    document.addEventListener("visibilitychange", onVisibility);
    void request();
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (lock !== null) release(lock);
    };
  }, [active]);
}
