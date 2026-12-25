"use client";

import { useEffect, useRef } from "react";
import { claimSignInMarker, hasSignInMarker, takeSignInMarker } from "./signIn";
import { LATE_WALLET_MS, watchForWallet } from "./watchForWallet";

/**
 * Starts the sign-in once on a page opened from the MetaMask link. The mark in the address is the whole state: whoever removes it
 * starts, so a second button, a re-render, a reload or a refusal in the wallet starts nothing. `ready` is false while the page
 * cannot sign in yet; `giveUp` is true when nothing says it ever will, and the mark then goes after the same wait as elsewhere.
 */
export function useAutoSignIn(start: () => unknown, { ready = true, signedIn = false, giveUp = false }: { ready?: boolean; signedIn?: boolean; giveUp?: boolean } = {}): void {
  const latest = useRef(start);
  latest.current = start;
  // Says that a button here will use the mark, ready or not, so that the page's sweep leaves it.
  useEffect(() => claimSignInMarker(), []);
  useEffect(() => {
    if (!giveUp) return;
    const timer = setTimeout(takeSignInMarker, LATE_WALLET_MS);
    return () => clearTimeout(timer);
  }, [giveUp]);
  useEffect(() => {
    if (!ready || !hasSignInMarker()) return;
    return watchForWallet(
      () => {
        if (takeSignInMarker() && !signedIn) void latest.current();
      },
      // Without a wallet this is an ordinary browser, where there is nothing to start.
      { onExpired: () => void takeSignInMarker() },
    );
  }, [ready, signedIn]);
}
