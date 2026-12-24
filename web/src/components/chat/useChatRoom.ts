"use client";

import type { ChatMessageView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useHiddenPlayers } from "../../lib/chat/hidden";
import { unreadCount } from "../../lib/chat/room";
import { useChat, type Chat } from "../../lib/chat/useChat";

const SEEN_KEY = "tp-chat-seen";

export interface ChatRoom extends ReturnType<typeof useHiddenPlayers> {
  chat: Chat;
  /** The messages of everyone this browser does not hide. */
  shown: ChatMessageView[];
  /** Messages of others since the chat was last read in this browser, on any page of the site. */
  unread: number;
  markRead: () => void;
}

/** Whether the browser tab is in front: a message that comes while it is not has not been read. */
function useTabInFront(): boolean {
  const [front, setFront] = useState(true);
  useEffect(() => {
    const onChange = (): void => setFront(document.visibilityState === "visible");
    onChange();
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return front;
}

const parseSeen = (raw: string | null): number | null => (raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null);

/** The id the browser last read, or the newest message for one that never opened the chat. */
function storedSeen(newest: number): number {
  let stored: number | null = null;
  try {
    stored = parseSeen(localStorage.getItem(SEEN_KEY));
  } catch {
    // Blocked storage reads as nothing seen.
  }
  return stored === null ? newest : Math.min(stored, newest);
}

/** The chat with its unread count. `open`: the full chat is on the screen. */
export function useChatRoom(username: string | null, open: boolean): ChatRoom {
  const chat = useChat(username);
  const players = useHiddenPlayers();
  const { hidden } = players;
  const reading = useTabInFront() && open;
  const [seenId, setSeenId] = useState<number | null>(null);
  const newest = chat.messages.at(-1)?.id ?? 0;
  const loaded = chat.phase === "on";
  useEffect(() => {
    if (loaded) setSeenId((seen) => (reading ? newest : (seen ?? storedSeen(newest))));
  }, [loaded, reading, newest]);
  useEffect(() => {
    if (seenId === null) return;
    try {
      localStorage.setItem(SEEN_KEY, String(seenId));
    } catch {
      // Without storage the marker lives as long as the page does.
    }
  }, [seenId]);
  // Read in another tab of this browser is read here too.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      const other = event.key === SEEN_KEY ? parseSeen(event.newValue) : null;
      if (other !== null) setSeenId((seen) => (seen === null ? seen : Math.max(seen, other)));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const markRead = useCallback(() => setSeenId((seen) => (seen === null ? seen : newest)), [newest]);
  const shown = useMemo(() => chat.messages.filter((m) => !hidden.has(m.username)), [chat.messages, hidden]);
  return { ...players, chat, shown, markRead, unread: reading || seenId === null ? 0 : unreadCount(chat.messages, seenId, username, hidden) };
}
