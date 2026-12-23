"use client";

import type { FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useState } from "react";
import { loadFaucet } from "./claim";

export interface Faucet {
  /** What the server offers this account; null until it has answered. */
  faucet: FaucetView | null;
  /** Records a claim that was just sent. */
  claimed: (claim: FaucetClaimView) => void;
  /** Asks the server again what it offers. */
  reloadFaucet: () => void;
}

/** True while pressing the claim button would send something. */
export const claimOpen = (faucet: FaucetView | null): boolean => faucet !== null && faucet.enabled && faucet.available && faucet.claim === null;

/** The test-TEL claim as the server offers it to `address`. `onClaimed` runs once a claim is confirmed. */
export function useFaucet(address: string | null, { enabled = true, onClaimed }: { enabled?: boolean; onClaimed?: () => void } = {}): Faucet {
  const [faucet, setFaucet] = useState<FaucetView | null>(null);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void loadFaucet().then((view) => live && setFaucet(view));
    return () => {
      live = false;
    };
  }, [address, enabled, asked]);

  const claimed = useCallback(
    (claim: FaucetClaimView): void => {
      setFaucet((view) => (view === null ? view : { ...view, claim }));
      onClaimed?.();
    },
    [onClaimed],
  );
  const reloadFaucet = useCallback(() => setAsked((n) => n + 1), []);
  return { faucet, claimed, reloadFaucet };
}
