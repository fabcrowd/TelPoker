"use client";

import type { ChatMessageView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useHiddenPlayers } from "../../lib/chat/hidden";
import { unreadCount } from "../../lib/chat/room";
import { useChat, type Chat } from "../../lib/chat/useChat";

const SEEN_KEY = "tp-chat-seen";
const TAB_KEY = "tp-chat-tab";

export type RoomTab = "table" | "global";

/** The two rooms of a table page. */
export interface RoomTabs {
  table: number;
  tab: RoomTab;
  pick: (tab: RoomTab) => void;
  unread: Record<RoomTab, number>;
  /** The player has a seat here, or one held for them, so may write to the table. The server has the last word. */
  seated: boolean;
}

export interface ChatRoom extends ReturnType<typeof useHiddenPlayers> {
  chat: Chat;
  /** The messages of everyone this browser does not hide, of both rooms at a table, in time order. */
  shown: ChatMessageView[];
  /** Messages of others since the chat was last read in this browser, on any page of the site. */
  unread: number;
  markRead: () => void;
  /** Null where there is only Global. */
  tabs: RoomTabs | null;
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
function storedSeen(key: string, newest: number): number {
  let stored: number | null = null;
  try {
    stored = parseSeen(localStorage.getItem(key));
  } catch {
    // Blocked storage reads as nothing seen.
  }
  return stored === null ? newest : Math.min(stored, newest);
}

/** How far one room has been read, kept under `key`. */
function useSeen(key: string, newest: number, loaded: boolean, reading: boolean): { seenId: number | null; markRead: () => void } {
  const [seen, setSeen] = useState<{ key: string; id: number } | null>(null);
  // Another table's marker says nothing about this one.
  const seenId = seen?.key === key ? seen.id : null;
  useEffect(() => {
    if (loaded) setSeen((now) => ({ key, id: reading ? newest : now?.key === key ? now.id : storedSeen(key, newest) }));
  }, [key, loaded, reading, newest]);
  useEffect(() => {
    if (seen === null) return;
    try {
      localStorage.setItem(seen.key, String(seen.id));
    } catch {
      // Without storage the marker lives as long as the page does.
    }
  }, [seen]);
  // Read in another tab of this browser is read here too.
  useEffect(() => {
    const onStorage = (event: StorageEvent): void => {
      const other = event.key === key ? parseSeen(event.newValue) : null;
      if (other !== null) setSeen((now) => (now === null ? now : { key: now.key, id: Math.max(now.id, other) }));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  const markRead = useCallback(() => setSeen((now) => (now === null ? now : { key: now.key, id: newest })), [newest]);
  return { seenId, markRead };
}

/** The tab somebody picked stays picked for this browser. */
function usePickedTab(): [RoomTab | null, (tab: RoomTab) => void] {
  const [picked, setPicked] = useState<RoomTab | null>(null);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(TAB_KEY);
      if (stored === "table" || stored === "global") setPicked(stored);
    } catch {
      // Blocked storage reads as nothing picked.
    }
  }, []);
  const pick = useCallback((tab: RoomTab): void => {
    setPicked(tab);
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      // Without storage the pick lives as long as the page does.
    }
  }, []);
  return [picked, pick];
}

/** The chat with its unread count. `open`: the full chat is on the screen. `at`: the table of a table page, and whether the player has a seat there. */
export function useChatRoom(username: string | null, open: boolean, at?: { table: number; seated: boolean }): ChatRoom {
  const chat = useChat(username, at?.table);
  const players = useHiddenPlayers();
  const { hidden } = players;
  const reading = useTabInFront() && open;
  const [picked, pick] = usePickedTab();
  const table = chat.table ?? null;
  const seated = at?.seated === true;
  const byDefault: RoomTab = seated ? "table" : "global";
  // The default is decided when the chat opens: a seat that comes or goes must not move somebody away from what they are writing.
  const [opened, setOpened] = useState<RoomTab | null>(null);
  useEffect(() => {
    setOpened((was) => (open && table !== null ? (was ?? byDefault) : null));
  }, [open, table, byDefault]);
  const tab: RoomTab = table === null ? "global" : (picked ?? (open ? opened : null) ?? byDefault);
  const loaded = chat.phase === "on";
  const global = useMemo(() => chat.messages.filter((m) => m.table === undefined), [chat.messages]);
  const local = useMemo(() => chat.messages.filter((m) => m.table !== undefined && m.table === table), [chat.messages, table]);
  const seenGlobal = useSeen(SEEN_KEY, global.at(-1)?.id ?? 0, loaded, reading && tab === "global");
  const seenTable = useSeen(`${SEEN_KEY}-table-${table}`, local.at(-1)?.id ?? 0, loaded && table !== null, reading && tab === "table");
  const count = (messages: ChatMessageView[], seenId: number | null, read: boolean): number =>
    read || seenId === null ? 0 : unreadCount(messages, seenId, username, hidden);
  const unread = { global: count(global, seenGlobal.seenId, reading && tab === "global"), table: count(local, seenTable.seenId, reading && tab === "table") };
  const markGlobal = seenGlobal.markRead;
  const markTable = seenTable.markRead;
  const markRead = useCallback(() => {
    markGlobal();
    markTable();
  }, [markGlobal, markTable]);
  const shown = useMemo(() => chat.messages.filter((m) => !hidden.has(m.username)), [chat.messages, hidden]);
  const tabs = table === null ? null : { table, tab, pick, unread, seated };
  return { ...players, chat, shown, markRead, unread: unread.global + unread.table, tabs };
}
