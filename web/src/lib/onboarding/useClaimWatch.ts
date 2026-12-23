// A claim whose transfer was sent but is not confirmed: ask the server again for about two minutes, until it shows up.
import type { FaucetClaimView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useState } from "react";
import { loadFaucet } from "./claim";

export const CLAIM_POLL_MS = 5_000;
export const CLAIM_POLL_TRIES = 24;

export type ClaimWatch = "idle" | "waiting" | "gave-up";

export function useClaimWatch(onFound: (claim: FaucetClaimView) => void): { watch: ClaimWatch; start: () => void; stop: () => void } {
  const [watch, setWatch] = useState<ClaimWatch>("idle");

  useEffect(() => {
    if (watch !== "waiting") return;
    let live = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const ask = async (): Promise<void> => {
      tries += 1;
      // A read that fails is one try used, nothing more.
      const view = await loadFaucet().catch(() => null);
      if (!live) return;
      if (view?.claim) {
        setWatch("idle");
        onFound(view.claim);
      } else if (tries >= CLAIM_POLL_TRIES) setWatch("gave-up");
      else timer = setTimeout(() => void ask(), CLAIM_POLL_MS);
    };
    timer = setTimeout(() => void ask(), CLAIM_POLL_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [watch, onFound]);

  const start = useCallback(() => setWatch("waiting"), []);
  const stop = useCallback(() => setWatch("idle"), []);
  return { watch, start, stop };
}
