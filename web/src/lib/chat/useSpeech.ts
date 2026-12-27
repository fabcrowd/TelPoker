"use client";

import type { ChatMessageView } from "@telcoinpoker/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { PREVIEW_CHARS } from "./room";

/** How long a bubble stays at the seat. */
export const SPEECH_MS = 6_000;
/** A longer message stays longer: so much for each character past a short line, up to what a bubble shows. */
const SPEECH_SHORT_CHARS = 20;
const SPEECH_MS_PER_CHAR = 70;
export const speechMs = (text: string): number => SPEECH_MS + Math.max(0, Math.min(PREVIEW_CHARS, [...text].length) - SPEECH_SHORT_CHARS) * SPEECH_MS_PER_CHAR;

/** The newest message of each player for a few seconds after it came, by username. What was there when the page loaded is old and never shows,
 * and neither is anything a later history load brought (`historyTop`). */
export function useSpeech(messages: readonly ChatMessageView[], loaded: boolean, historyTop: number): ReadonlyMap<string, ChatMessageView> {
  const heard = useRef<number | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const [spoken, setSpoken] = useState<ReadonlyMap<string, ChatMessageView>>(new Map());
  useEffect(() => {
    if (!loaded) return;
    const since = heard.current;
    heard.current = Math.max(since ?? 0, messages.at(-1)?.id ?? 0);
    if (since === null) return;
    const fresh = messages.filter((m) => m.id > since && m.id > historyTop);
    if (fresh.length === 0) return;
    setSpoken((now) => new Map([...now, ...fresh.map((m) => [m.username, m] as const)]));
    for (const said of fresh) {
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        setSpoken((now) => new Map([...now].filter(([, m]) => m.id !== said.id)));
      }, speechMs(said.text));
      timers.current.add(timer);
    }
  }, [messages, loaded, historyTop]);
  useEffect(() => {
    const running = timers.current;
    return () => running.forEach(clearTimeout);
  }, []);
  // A message that was taken down, or whose writer is hidden now, leaves the seat at once.
  return useMemo(() => new Map([...spoken].filter(([, m]) => messages.some((x) => x.id === m.id))), [spoken, messages]);
}
