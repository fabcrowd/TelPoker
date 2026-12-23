"use client";

import type { PublicTableState } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef } from "react";
import { forgetClaimAmount, myClaim, myClaimHold, readClaimAmount, rememberClaimAmount } from "../../lib/table/seatClaim";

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
  /** The ordinary buy-in from the sit panel. */
  buyIn: (seat: number, wei: bigint) => void;
  /** Opens the sit panel, for a held seat whose amount is not known or no longer covered. */
  askAmount: (seat: number) => void;
}

/** My claim of a bot's seat: the wait for the hand to end, and the buy-in once a seat is held for me. */
export function useSeatClaim({ tableId, state, username, account, ready, lobby, noticeSeq, serverError, buyIn, askAmount }: SeatClaimInput) {
  const claimed = myClaim(state, username);
  const hold = myClaimHold(state, username, Date.now());
  const seated = username !== null && state?.seats.some((s) => s.username === username) === true;
  const pending = username !== null && state?.pending.some((p) => p.kind === "buyIn" && p.username === username) === true;
  // Each hold is answered once: a buy-in is never sent again by itself.
  const answered = useRef<string | null>(null);
  const holdKey = hold === null ? null : `${hold.seat}:${hold.untilMs}`;
  const under = claimed !== null || hold !== null;
  const loaded = state !== null && username !== null;
  // A claim that was sent and not yet listed: the notice count at that moment. An error that comes first refused it.
  const unlisted = useRef<number | null>(null);

  // A table without my claim or hold forgets the amount, also when this page never saw them end: it must not pay for a later claim.
  // A claim just sent is the exception: the server has not heard of it yet.
  useEffect(() => {
    if (account === null || !loaded) return;
    if (seated || (!under && unlisted.current === null)) forgetClaimAmount(tableId, account);
  }, [tableId, account, loaded, seated, under]);

  useEffect(() => {
    if (unlisted.current === null) return;
    if (!under) {
      if (noticeSeq === unlisted.current || !serverError) return;
      if (account !== null) forgetClaimAmount(tableId, account);
    }
    unlisted.current = null;
  }, [tableId, account, under, noticeSeq, serverError]);

  useEffect(() => {
    if (hold === null || !ready || seated || pending || account === null || lobby === null || answered.current === holdKey) return;
    answered.current = holdKey;
    const wei = readClaimAmount(tableId, account);
    // Spent before it is sent: after a refusal and a reload the player chooses again.
    forgetClaimAmount(tableId, account);
    if (wei !== null && wei <= lobby) return buyIn(hold.seat, wei);
    askAmount(hold.seat);
  }, [hold, holdKey, ready, seated, pending, account, lobby, tableId, buyIn, askAmount]);

  const remember = useCallback(
    (wei: bigint): void => {
      unlisted.current = noticeSeq;
      if (account !== null) rememberClaimAmount(tableId, account, wei);
    },
    [tableId, account, noticeSeq],
  );
  const forget = (): void => {
    if (account !== null) forgetClaimAmount(tableId, account);
  };

  return {
    /** A claim or a held seat of mine is under way: no bot's seat is offered. */
    busy: under,
    waiting: claimed,
    /** The seat held for me that no buy-in of mine is on the way into. */
    heldSeat: hold !== null && !pending && !seated ? hold.seat : null,
    remember,
    forget,
  };
}
