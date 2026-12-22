"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export const NOTICE_MS = 6000;
/** A notice with a button in it stays longer, so there is time to press it. */
const ACTION_NOTICE_MS = 20_000;

const STICKY_CODES = new Set(["NO_PROFILE", "NOT_AUTHENTICATED", "AUTH_FAILED"]);
const STICKY_TEXT = /username|session key|switch back|network|connect your wallet|sign in|halted/i;

/** A notice that needs the player to do something stays until it is resolved; a refusal or a transient read failure fades. */
export function isStickyNotice(text: string, code: string | null): boolean {
  return (code !== null && STICKY_CODES.has(code)) || STICKY_TEXT.test(text);
}

/**
 * The notice while it is still worth showing: a transient one disappears about 6 s after it appeared, or when the hand id changes,
 * whichever is first. A sticky one stays until it is replaced or cleared by its source. `raise` numbers the notice: the same text
 * under a new number is a new notice and shows again.
 */
export function useExpiringNotice(text: string | null, sticky: boolean, handId: string | null, ms: number = NOTICE_MS, raise = 0): string | null {
  const [gone, setGone] = useState<{ text: string; raise: number } | null>(null);
  const lastHand = useRef(handId);
  useEffect(() => {
    if (text === null || sticky) return;
    setGone(null);
    const timer = setTimeout(() => setGone({ text, raise }), ms);
    return () => clearTimeout(timer);
  }, [text, sticky, ms, raise]);
  useEffect(() => {
    if (lastHand.current === handId) return;
    lastHand.current = handId;
    // A new hand ends any transient notice.
    if (text !== null && !sticky) setGone({ text, raise });
  }, [handId, text, sticky, raise]);
  return text !== null && (sticky || gone?.text !== text || gone.raise !== raise) ? text : null;
}

const AUTH_CODES = new Set(["NOT_AUTHENTICATED", "AUTH_FAILED"]);

/** True when the notice numbered `raise` asked for the session key to be proven and the socket has reported it proven since. */
export function useAuthResolved(code: string | null, raise: number, authed: boolean): boolean {
  const [provenAt, setProvenAt] = useState<number | null>(null);
  const wasAuthed = useRef(authed);
  const latestRaise = useRef(raise);
  latestRaise.current = raise;
  useEffect(() => {
    if (authed && !wasAuthed.current) setProvenAt(latestRaise.current);
    wasAuthed.current = authed;
  }, [authed]);
  return code !== null && AUTH_CODES.has(code) && provenAt !== null && raise <= provenAt;
}

/** What a local notice can offer beside its text: the player's own wallet exit. */
export type LocalNoticeAction = "leave-direct";

export interface LocalNotice {
  text: string;
  action?: LocalNoticeAction;
}

export interface LocalNotices {
  /** The last notice raised, also after it stopped showing. */
  last: LocalNotice | null;
  /** The notice to show now, or null. */
  shown: LocalNotice | null;
  raise: (text: string, action?: LocalNoticeAction) => void;
  /** Forgets the notice: something newer took its place. */
  clear: () => void;
}

/**
 * Notices the page raises itself, about something the player just did. Every one ends by itself, whatever its words, and raising the same
 * text again shows it again. A new hand ends one early, except when it carries an action the player may still need.
 */
export function useLocalNotice(handId: string | null): LocalNotices {
  const [last, setLast] = useState<LocalNotice | null>(null);
  const [shown, setShown] = useState<LocalNotice | null>(null);
  const raise = useCallback((text: string, action?: LocalNoticeAction): void => {
    const next = { text, action };
    setLast(next);
    setShown(next);
  }, []);
  const clear = useCallback((): void => {
    setLast(null);
    setShown(null);
  }, []);
  useEffect(() => {
    if (shown === null) return;
    const timer = setTimeout(() => setShown(null), shown.action ? ACTION_NOTICE_MS : NOTICE_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  useEffect(() => setShown((current) => (current?.action ? current : null)), [handId]);
  return { last, shown, raise, clear };
}
