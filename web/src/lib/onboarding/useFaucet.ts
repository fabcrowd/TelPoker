"use client";

import type { FaucetClaimView, FaucetDirectView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "../api";
import { useSilentWallet } from "../walletWait";
import { FAUCET_OFF_VIEW, loadFaucet, refusalText, sendClaim } from "./claim";
import { claimDirect, DIRECT_NOT_ARRIVED, loadSentClaim, usableFaucet, type DirectTarget } from "./directClaim";
import { useClaimWatch, type ClaimWatch } from "./useClaimWatch";
import { useSentClaim } from "./useSentClaim";

/** The free claim of one account: what the server offers and how the player's own claim is going. Every place that shows it shares this. */
export interface Faucet {
  /** What the server offers this account; null until it has answered. `direct` is there only when this page can take that way. */
  faucet: FaucetDirectView | null;
  /** A signed claim may still land: no second one is asked for until it is settled. */
  held?: boolean;
  /** This visit's claim was paid into the lobby balance. */
  intoLobby?: boolean;
  /** The wallet is being waited for. */
  asking?: boolean;
  /** It has not answered for long enough that the player should look in the wallet app. */
  silent?: boolean;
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
export const claimOpen = ({ faucet, watch, held }: Pick<Faucet, "faucet" | "watch" | "held">): boolean =>
  faucet !== null && faucet.enabled && faucet.available && !faucet.failed && faucet.claim === null && watch !== "waiting" && !held;

/** True from the press until the claim's outcome is known. */
export const claimOnItsWay = ({ busy, watch }: Pick<Faucet, "busy" | "watch">): boolean => busy || watch === "waiting";

/** The test-TEL claim as the server offers it to `address`. `onClaimed` runs once a claim is confirmed. */
export function useFaucet(address: string | null, { enabled = true, onClaimed }: { enabled?: boolean; onClaimed?: () => void } = {}): Faucet {
  const [faucet, setFaucet] = useState<FaucetDirectView | null>(null);
  const [intoLobby, setIntoLobby] = useState(false);
  // Numbers the open wallet request, 0 for none, so that each one is timed afresh.
  const [request, setRequest] = useState(0);
  const requests = useRef(0);
  const silent = useSilentWallet(request);
  const target = useRef<DirectTarget | null>(null);
  const offer = useRef<FaucetDirectView | null>(null);
  offer.current = faucet;
  const pressed = useRef(false);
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
  const { watch: signedWatch, hold } = useSentClaim(address, enabled, {
    onClaim: (claim, inLobby) => {
      setIntoLobby(inLobby);
      arrived(claim);
    },
    onFailed: setFaucet,
    onGone: () => {
      setRefusal(DIRECT_NOT_ARRIVED);
      setAsked((n) => n + 1);
    },
  });

  // Another account: nothing of the last one's claim is its own.
  useEffect(() => {
    setFaucet(null);
    setIntoLobby(false);
    setRequest(0);
    target.current = null;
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
      const loaded = await loadFaucet();
      const { view, target: found } =
        loaded.direct === undefined
          ? { view: loaded, target: null }
          : await usableFaucet(loaded, address).catch(() => ({ view: { ...loaded, direct: undefined }, target: null }));
      if (!live) return;
      target.current = found;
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

  const refuse = useCallback((error: unknown): void => {
    // The server's final word on this claim (failed, or already paid): an earlier watch has nothing left to wait for.
    if (error instanceof ApiError && error.code === "FAUCET_CLAIMED") stop();
    setRefusal(refusalText(error));
    setAsked((n) => n + 1);
  }, [stop]);

  /** The one-signature way. True when today's claim is to be sent instead. */
  const signed = useCallback(async (claimant: string, into: DirectTarget, maxExpirySeconds: number): Promise<boolean> => {
    // Another tab may have sent one: it is watched, and no second key replaces its.
    const open = loadSentClaim(claimant);
    if (open !== null) {
      hold(claimant, open);
      return false;
    }
    setRequest(++requests.current);
    const outcome = await claimDirect(into, maxExpirySeconds, () => setRequest(0));
    if (owner.current !== claimant) return false;
    setRequest(0);
    switch (outcome.kind) {
      case "done":
        stop();
        setIntoLobby(outcome.inLobby);
        arrived(outcome.claim);
        return false;
      case "pending":
        hold(claimant, outcome.sent);
        return false;
      case "stopped":
        setRefusal(outcome.text);
        return false;
      case "refused":
        refuse(outcome.error);
        return false;
      case "today":
        target.current = null;
        setAsked((n) => n + 1);
        return true;
    }
  }, [arrived, hold, refuse, stop]);

  const claim = useCallback(async (): Promise<void> => {
    const claimant = owner.current;
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setRefusal(null);
    try {
      const direct = offer.current?.direct;
      const into = target.current;
      if (direct && into !== null && into.owner === claimant && !(await signed(claimant, into, direct.maxExpirySeconds))) return;
      const done = await sendClaim();
      if (owner.current !== claimant) return;
      stop();
      arrived(done);
    } catch (error) {
      if (owner.current !== claimant) return;
      // Sent but not confirmed: not a refusal, and the faucet's state is read by the watch.
      if (error instanceof ApiError && error.code === "FAUCET_PENDING") start();
      else refuse(error);
    } finally {
      pressed.current = false;
      if (owner.current === claimant) setBusy(false);
    }
  }, [arrived, start, stop, signed, refuse]);

  const held = signedWatch !== null;
  const watched = signedWatch ?? watch;
  const asking = request !== 0;
  return useMemo(() => ({ faucet, busy, watch: watched, sent, refusal, claim, held, intoLobby, asking, silent }), [faucet, busy, watched, sent, refusal, claim, held, intoLobby, asking, silent]);
}
