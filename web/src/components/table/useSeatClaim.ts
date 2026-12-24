"use client";

import type { PublicTableState } from "@telcoinpoker/shared";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { forgetClaim, myClaim, myClaimHold, readClaim, rememberClaim } from "../../lib/table/seatClaim";
import { useOwnEnd } from "./useTopUp";

/** How long a stored amount waits for a claim the table does not list: it may still be on its way, also over a reload. */
const UNLISTED_MS = 30_000;
/** As long as the page shows "Sitting…" for a buy-in it has sent. */
const SENDING_MS = 30_000;

export interface SeatClaimInput {
  tableId: number;
  /** The raw socket state, never one held back for an animation. */
  state: PublicTableState | null;
  username: string | null;
  account: string | null;
  /** The session key is there and the table service has accepted it. */
  ready: boolean;
  lobby: bigint | null;
  noticeSeq: number;
  /** The last notice is an error of the table service, not one of the page's own. */
  serverError: boolean;
  /** The ordinary buy-in from the sit panel. It settles once the buy-in is sent or given up. */
  buyIn: (seat: number, wei: bigint) => Promise<unknown>;
  /** Opens the sit panel, for a held seat whose amount is not known or no longer covered. */
  askAmount: (seat: number) => void;
}

/** My claim of a bot's seat: the wait for the hand to end, and the buy-in once a seat is held for me. */
export function useSeatClaim({ tableId, state, username, account, ready, lobby, noticeSeq, serverError, buyIn, askAmount }: SeatClaimInput) {
  const listed = myClaim(state, username);
  const claimed = listed?.seat ?? null;
  const listedId = listed?.claimId;
  const hold = useOwnEnd(myClaimHold(state, username));
  const seated = username !== null && state?.seats.some((s) => s.username === username) === true;
  const pending = username !== null && state?.pending.some((p) => p.kind === "buyIn" && p.username === username) === true;
  // Each hold is answered once: a buy-in is never sent again by itself.
  const answered = useRef<string | null>(null);
  const holdKey = hold === null ? null : `${hold.seat}:${hold.untilMs}`;
  const under = claimed !== null || hold !== null;
  const loaded = state !== null && username !== null;
  // A claim that was sent and not yet listed: the notice count at that moment. An error that comes first refused it.
  const unlisted = useRef<number | null>(null);

  // This page saw my claim or hold, so their absence now means they are over.
  const listedHere = useRef(false);
  // Counts the claims sent, so that one the table never lists starts its wait too.
  const [sends, setSends] = useState(0);
  // The buy-in of this hold is on its way: the held line would only flash before "Sitting…".
  const [sending, setSending] = useState<string | null>(null);

  // A table without my claim or hold forgets the amount. One that never listed them gets a moment first: after a reload the
  // table may not have taken the claim yet.
  useEffect(() => {
    if (account === null || !loaded) return;
    if (seated) return forgetClaim(tableId, account);
    if (under) {
      listedHere.current = true;
      return;
    }
    if (listedHere.current) return forgetClaim(tableId, account);
    const timer = setTimeout(() => forgetClaim(tableId, account), UNLISTED_MS);
    return () => clearTimeout(timer);
  }, [tableId, account, loaded, seated, under, sends]);

  // Another claim of mine than the amount was chosen for, made in another tab: the amount is not its.
  useEffect(() => {
    if (account === null || claimed === null) return;
    const kept = readClaim(tableId, account);
    if (kept !== null && kept.claimId !== listedId) forgetClaim(tableId, account);
  }, [tableId, account, claimed, listedId]);

  useEffect(() => {
    if (unlisted.current === null) return;
    if (!under) {
      if (noticeSeq === unlisted.current || !serverError) return;
      if (account !== null) forgetClaim(tableId, account);
    }
    unlisted.current = null;
  }, [tableId, account, under, noticeSeq, serverError]);

  // Before the paint, so that the held line is never seen for a buy-in that is about to go.
  useLayoutEffect(() => {
    if (hold === null || !ready || seated || pending || account === null || lobby === null || answered.current === holdKey) return;
    answered.current = holdKey;
    const kept = readClaim(tableId, account);
    // Spent before it is sent: after a refusal and a reload the player chooses again.
    forgetClaim(tableId, account);
    // Only the claim the amount was chosen for may spend it.
    if (kept === null || kept.claimId !== hold.claimId || kept.wei > lobby) return askAmount(hold.seat);
    setSending(holdKey);
    const done = (): void => setSending(null);
    void buyIn(hold.seat, kept.wei).then(done, done);
  }, [hold, holdKey, ready, seated, pending, account, lobby, tableId, buyIn, askAmount]);

  // A send that never settles must not keep the line hidden with nothing sent.
  useEffect(() => {
    if (sending === null) return;
    const timer = setTimeout(() => setSending(null), SENDING_MS);
    return () => clearTimeout(timer);
  }, [sending]);

  const remember = useCallback(
    (wei: bigint, claimId: string): void => {
      unlisted.current = noticeSeq;
      listedHere.current = false;
      setSends((n) => n + 1);
      if (account !== null) rememberClaim(tableId, account, wei, claimId);
    },
    [tableId, account, noticeSeq],
  );
  const forget = (): void => {
    if (account !== null) forgetClaim(tableId, account);
  };

  return {
    /** A claim or a held seat of mine is under way: no bot's seat is offered. */
    busy: under,
    waiting: claimed,
    /** The seat held for me that no buy-in of mine is on the way into. */
    heldSeat: hold !== null && !pending && !seated && sending !== holdKey ? hold.seat : null,
    remember,
    forget,
  };
}
