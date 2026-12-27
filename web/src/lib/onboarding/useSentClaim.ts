// A signed claim whose outcome is not known: ask the chain and the server until it is, often at first and then slowly. It is
// kept in the browser, so that a reload goes on watching and no second key replaces the one that may still land.
import type { FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import { loadFaucet } from "./claim";
import { chainHasKey, endSentClaim, loadSentClaim, signatureRanOut, type SentClaim } from "./directClaim";
import { CLAIM_POLL_MS, CLAIM_POLL_TRIES, CLAIM_SLOW_POLL_MS } from "./useClaimWatch";

export interface SentClaimHandlers {
  /** The server shows the claim; `inLobby` when the chain shows the signed key and expiry too. */
  onClaim: (claim: FaucetClaimView, inLobby: boolean) => void;
  onFailed: (view: FaucetView) => void;
  /** The signature ran out and the server shows no claim. */
  onGone: () => void;
}

export function useSentClaim(address: string | null, enabled: boolean, handlers: SentClaimHandlers) {
  const [held, setHeld] = useState<{ owner: string; sent: SentClaim } | null>(null);
  const [slow, setSlow] = useState(false);
  const on = useRef(handlers);
  on.current = handlers;
  const sent = held !== null && held.owner === address ? held.sent : null;

  const hold = useCallback((owner: string, claim: SentClaim): void => {
    setSlow(false);
    setHeld({ owner, sent: claim });
  }, []);

  useEffect(() => {
    if (!enabled || address === null) return;
    const kept = loadSentClaim(address);
    if (kept !== null) hold(address, kept);
  }, [address, enabled, hold]);

  useEffect(() => {
    if (sent === null || address === null) return;
    const owner = address as Address;
    let live = true;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const next = (): void => {
      timer = setTimeout(() => void ask(), tries < CLAIM_POLL_TRIES ? CLAIM_POLL_MS : CLAIM_SLOW_POLL_MS);
    };
    const end = (dropKey: boolean): void => {
      endSentClaim(owner, sent, dropKey);
      setHeld(null);
    };
    const ask = async (): Promise<void> => {
      // Nobody reads a hidden tab.
      if (document.visibilityState === "hidden") return next();
      tries += 1;
      const landed = await chainHasKey(owner, sent).catch(() => null);
      const view = await loadFaucet();
      if (!live) return;
      if (view.claim) {
        end(false);
        return on.current.onClaim(view.claim, landed === "signed");
      }
      if (view.failed) {
        end(true);
        return on.current.onFailed(view);
      }
      // A copied signature can set the key while the deposit reverts, so the key on the chain does not mean a claim is coming.
      // `chainHasKey` has already kept and promoted such a key.
      if (landed !== null && view.enabled && signatureRanOut(sent)) {
        end(!landed);
        return on.current.onGone();
      }
      if (tries >= CLAIM_POLL_TRIES) setSlow(true);
      next();
    };
    next();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [sent, address]);

  return { watch: sent === null ? null : slow ? ("slow" as const) : ("waiting" as const), hold };
}
