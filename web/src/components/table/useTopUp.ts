"use client";

import type { PublicTableState, SeatHoldView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useReducer, useRef, useState, type RefObject } from "react";
import { clampBuyIn, holdEndMs, myHold, readBuyIn, rememberBuyIn } from "../../lib/table/topUp";

export const BUY_WAIT_MS = 60_000;
export const TOPPING_UP_TEXT = "Topping up…";
export const UNFINISHED_TEXT = "The top-up did not finish. Check the table: if you have no seat, pick one to buy in again.";

export interface TopUpInput {
  tableId: number;
  /** The raw socket state, never one held back for an animation. */
  state: PublicTableState | null;
  username: string | null;
  /** The session key is there and the table service has accepted it. */
  ready: boolean;
  lobby: bigint | null;
  noticeSeq: number;
  auto: boolean;
  /** The page has not finished showing the hand: saying "out of chips" now would cover or give away the result. */
  waiting: boolean;
  /** The hand a way of leaving was pressed in ("" between hands); null when none was. */
  left: RefObject<string | null>;
  saveAuto: (auto: boolean) => void;
  actions: RefObject<{ sit: (seat: number, wei: bigint) => Promise<boolean>; releaseSeat: () => void }>;
}

/** The one buy-in under way: sent once, watched until the state shows me seated, never sent again by itself. */
function useTopUpBuy({ tableId, state, username, noticeSeq, actions }: TopUpInput) {
  const flight = useRef<{ noticeSeq: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [unfinished, setUnfinished] = useState(false);
  const end = useCallback((): void => {
    flight.current = null;
    setSending(false);
  }, []);
  useEffect(() => () => void (flight.current = null), []);
  const seated = state?.seats.some((s) => s.username === username) === true;

  const send = useCallback((seat: number, wei: bigint, onSent?: () => void): void => {
    const mine = { noticeSeq };
    flight.current = mine;
    setSending(true);
    setUnfinished(false);
    void actions.current.sit(seat, wei).then((sent) => {
      if (sent) {
        rememberBuyIn(tableId, wei);
        onSent?.();
      } else if (flight.current === mine) end();
    });
  }, [actions, end, noticeSeq, tableId]);

  useEffect(() => {
    if (seated) setUnfinished(false);
    // A notice is a refusal or a removal: the player decides what comes next.
    if (flight.current !== null && (seated || flight.current.noticeSeq !== noticeSeq)) end();
  }, [seated, noticeSeq, end]);

  useEffect(() => {
    if (!sending) return;
    const timer = setTimeout(() => {
      setUnfinished(true);
      end();
    }, BUY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [sending, end]);

  return { sending, unfinished, send };
}

/**
 * A listed hold with its end by the device's clock (`holdEndMs`), or null once that has passed. Renders again then, in case the
 * server's word of it is late.
 */
export function useOwnEnd(hold: SeatHoldView | null): SeatHoldView | null {
  // By the server's own name for each hold, so that a later state does not start the count afresh.
  const ends = useRef(new Map<string, number>());
  const [, expired] = useReducer((n: number) => n + 1, 0);
  let end: number | undefined;
  if (hold !== null) {
    const name = `${hold.seat}:${hold.untilMs}`;
    end = ends.current.get(name) ?? holdEndMs(hold.untilMs, Date.now());
    ends.current.set(name, end);
  }
  useEffect(() => {
    if (end === undefined) return;
    const timer = setTimeout(expired, Math.max(0, end - Date.now()));
    return () => clearTimeout(timer);
  }, [end]);
  if (hold === null || end === undefined || end <= Date.now()) return null;
  return end === hold.untilMs ? hold : { ...hold, untilMs: end };
}

export function useTopUp(input: TopUpInput) {
  const { tableId, state, username, ready, lobby, auto, saveAuto, actions, left } = input;
  const { sending, unfinished, send } = useTopUpBuy(input);
  // Counted also before the session key is ready: the count starts when the page first sees the hold.
  const counted = useOwnEnd(myHold(state, username));
  const mine = ready ? counted : null;
  const key = mine === null ? null : `${mine.seat}:${mine.untilMs}`;
  // Once a hold has been shown, the later hands of the others do not take it off the screen again.
  const surfaced = useRef<string | null>(null);
  if (key !== null && !input.waiting && left.current === null) surfaced.current = key;
  const hold = key !== null && surfaced.current === key ? mine : null;
  // Each is the key of the hold it was done for, so a new bust starts afresh.
  const [closed, setClosed] = useState<string | null>(null);
  const [released, setReleased] = useState<string | null>(null);
  const autoTried = useRef<string | null>(null);
  const open = hold !== null && key !== released && !sending && left.current === null;
  const amount = state ? clampBuyIn(readBuyIn(tableId), state.rules) : 0n;

  const seated = state?.seats.some((s) => s.username === username) === true;
  useEffect(() => {
    if (seated) left.current = null;
  }, [seated, left]);

  // Dealt into a later hand: the leave did not happen, so it says nothing about a later bust.
  const handId = state?.hand?.handId;
  const dealtIn = state?.seats.some((s) => s.username === username && s.inHand) === true;
  useEffect(() => {
    if (dealtIn && handId !== undefined && handId !== left.current) left.current = null;
  }, [dealtIn, handId, left]);

  // The player wanted out: the held seat is given up at once.
  useEffect(() => {
    if (key === null || left.current === null || key === released) return;
    setReleased(key);
    actions.current.releaseSeat();
  }, [key, released, left, actions]);

  useEffect(() => {
    if (!open || hold === null || closed === key || autoTried.current === key || lobby === null) return;
    // Decided once, when the hold opens: Auto top up switched on later, here or in another tab, counts from the next bust.
    autoTried.current = key;
    if (!auto || lobby < amount) return;
    setClosed(key);
    send(hold.seat, amount);
  }, [auto, open, hold, closed, key, lobby, amount, send]);

  /** Sends nothing when the lobby balance does not hold the amount; the sheet shows why. */
  const confirm = (wei: bigint, again: boolean): void => {
    if (!open || hold === null || lobby === null || lobby < wei) return;
    autoTried.current = key;
    setClosed(key);
    send(hold.seat, wei, () => saveAuto(again));
  };
  const reopen = (): void => {
    autoTried.current = key;
    setClosed(null);
  };
  const leaveSeat = (): void => {
    setReleased(key);
    actions.current.releaseSeat();
  };
  const remember = useCallback((wei: bigint): void => rememberBuyIn(tableId, wei), [tableId]);

  // With the setting on, the popup is only the way out of an automatic attempt that cannot start.
  const popup = open && closed !== key && (!auto || autoTried.current === key || (lobby !== null && lobby < amount));
  const status = sending ? TOPPING_UP_TEXT : unfinished ? UNFINISHED_TEXT : null;
  return {
    busy: sending,
    /** A seat is mine to come back to: nothing else should pull the player away from the table. */
    holding: open || sending,
    hold: open ? hold : null,
    popup,
    bar: status !== null || (open && !popup),
    status,
    amount,
    auto,
    confirm,
    dismiss: (): void => setClosed(key),
    reopen,
    leaveSeat,
    remember,
  };
}

export type TopUp = ReturnType<typeof useTopUp>;
