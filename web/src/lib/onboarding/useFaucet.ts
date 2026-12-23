"use client";

import type { FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../api";
import { FAUCET_OFF_VIEW, loadFaucet, refusalText, sendClaim } from "./claim";
import { useClaimWatch, type ClaimWatch } from "./useClaimWatch";

/** The free claim of one account: what the server offers and how the player's own claim is going. Every place that shows it shares this. */
export interface Faucet {
  /** What the server offers this account; null until it has answered. */
  faucet: FaucetView | null;
  /** The claim is being sent now. */
  busy: boolean;
  /** A claim that was sent but is not confirmed yet. */
  watch: ClaimWatch;
  /** The claim was sent during this visit, not at an earlier one. */
  sent: boolean;
  /** Why the server refused the claim, in plain words, or null. */
  refusal: string | null;
  claim: () => Promise<void>;
}

/** Without an answer the server is asked again, a few times: one lost request must not hide the claim. */
export const FAUCET_RETRY_MS = 10_000;
const FAUCET_RETRIES = 3;

/** True while pressing the claim button would send something. */
export const claimOpen = ({ faucet, watch }: Pick<Faucet, "faucet" | "watch">): boolean =>
  faucet !== null && faucet.enabled && faucet.available && !faucet.failed && faucet.claim === null && watch !== "waiting";

/** True from the press until the claim's outcome is known. */
export const claimOnItsWay = ({ busy, watch }: Pick<Faucet, "busy" | "watch">): boolean => busy || watch === "waiting";

/** The test-TEL claim as the server offers it to `address`. `onClaimed` runs once a claim is confirmed. */
export function useFaucet(address: string | null, { enabled = true, onClaimed }: { enabled?: boolean; onClaimed?: () => void } = {}): Faucet {
  const [faucet, setFaucet] = useState<FaucetView | null>(null);
  const [asked, setAsked] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const owner = useRef(address);
  owner.current = address;
  // Held in a ref so the watch for a pending claim does not restart when the caller renders.
  const notify = useRef(onClaimed);
  notify.current = onClaimed;

  const arrived = useCallback((claim: FaucetClaimView): void => {
    setFaucet((view) => ({ ...(view ?? FAUCET_OFF_VIEW), claim }));
    setSent(true);
    notify.current?.();
  }, []);
  // `setFaucet` keeps one identity, as the watch needs.
  const { watch, start, stop } = useClaimWatch(arrived, setFaucet);

  // Another account: nothing of the last one's claim is its own.
  useEffect(() => {
    setFaucet(null);
    setBusy(false);
    setSent(false);
    setRefusal(null);
    stop();
  }, [address, stop]);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (left: number): Promise<void> => {
      const view = await loadFaucet();
      if (!live) return;
      // An answer from before a claim that has arrived since must not take it back.
      setFaucet((now) => (now?.claim ? { ...view, claim: view.claim ?? now.claim } : view));
      if (view === FAUCET_OFF_VIEW && left > 0) timer = setTimeout(() => void ask(left - 1), FAUCET_RETRY_MS);
    };
    void ask(FAUCET_RETRIES);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [address, enabled, asked]);

  const claim = useCallback(async (): Promise<void> => {
    const claimant = owner.current;
    setBusy(true);
    setRefusal(null);
    try {
      const done = await sendClaim();
      if (owner.current !== claimant) return;
      stop();
      arrived(done);
    } catch (error) {
      if (owner.current !== claimant) return;
      // Sent but not confirmed: not a refusal, and the faucet's state is read by the watch.
      if (error instanceof ApiError && error.code === "FAUCET_PENDING") start();
      else {
        // The server's final word on this claim (failed, or already paid): an earlier watch has nothing left to wait for.
        if (error instanceof ApiError && error.code === "FAUCET_CLAIMED") stop();
        setRefusal(refusalText(error));
        setAsked((n) => n + 1);
      }
    } finally {
      if (owner.current === claimant) setBusy(false);
    }
  }, [arrived, start, stop]);

  return useMemo(() => ({ faucet, busy, watch, sent, refusal, claim }), [faucet, busy, watch, sent, refusal, claim]);
}
