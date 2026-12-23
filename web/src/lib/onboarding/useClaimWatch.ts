// A claim whose transfer was sent but is not confirmed: ask the server again, often at first and then slowly, until it shows up.
import type { FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useState } from "react";
import { loadFaucet } from "./claim";

export const CLAIM_POLL_MS = 5_000;
export const CLAIM_POLL_TRIES = 24;
export const CLAIM_SLOW_POLL_MS = 30_000;

export type ClaimWatch = "idle" | "waiting" | "slow";

export function useClaimWatch(onFound: (claim: FaucetClaimView) => void, onFailed: (view: FaucetView) => void): { watch: ClaimWatch; start: () => void; stop: () => void } {
  const [watch, setWatch] = useState<ClaimWatch>("idle");
  // A new press starts the quick checks over; turning slow must not restart the loop.
  const [round, setRound] = useState(0);
  const watching = watch !== "idle";

  useEffect(() => {
    if (!watching) return;
    let live = true;
    let asking = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hidden = (): boolean => document.visibilityState === "hidden";
    // Nobody reads a hidden tab, so nothing is scheduled until it is shown again.
    const next = (): void => {
      clearTimeout(timer);
      if (!hidden()) timer = setTimeout(() => void ask(), tries < CLAIM_POLL_TRIES ? CLAIM_POLL_MS : CLAIM_SLOW_POLL_MS);
    };
    const ask = async (): Promise<void> => {
      asking = true;
      tries += 1;
      // A read that fails is one try used, nothing more.
      const view = await loadFaucet().catch(() => null);
      asking = false;
      if (!live) return;
      if (view?.claim) {
        setWatch("idle");
        onFound(view.claim);
        return;
      }
      // Nothing will arrive: there is nothing left to wait for.
      if (view?.failed) {
        setWatch("idle");
        onFailed(view);
        return;
      }
      if (tries >= CLAIM_POLL_TRIES) setWatch("slow");
      next();
    };
    const onVisibility = (): void => {
      if (hidden()) clearTimeout(timer);
      else if (!asking) {
        clearTimeout(timer);
        void ask();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    next();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [watching, round, onFound, onFailed]);

  const start = useCallback(() => {
    setWatch("waiting");
    setRound((n) => n + 1);
  }, []);
  const stop = useCallback(() => setWatch("idle"), []);
  return { watch, start, stop };
}
