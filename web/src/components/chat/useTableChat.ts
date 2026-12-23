"use client";

import { useEffect, useState } from "react";
import { useHiddenPlayers } from "../../lib/chat/hidden";
import { unreadCount } from "../../lib/chat/room";
import { useChat, type Chat } from "../../lib/chat/useChat";

export interface TableChat extends ReturnType<typeof useHiddenPlayers> {
  chat: Chat;
  /** Messages of others since the chat tab was last open. What was there when the page loaded counts as read. */
  unread: number;
}

/** The same room as in the lobby, with a count of what the player missed while the tab was closed. */
export function useTableChat(username: string | null, visible: boolean): TableChat {
  const chat = useChat(username);
  const players = useHiddenPlayers();
  const [seenId, setSeenId] = useState<number | null>(null);
  const newest = chat.messages.at(-1)?.id ?? 0;
  const loaded = chat.phase === "on";
  useEffect(() => {
    if (loaded) setSeenId((seen) => (visible || seen === null ? newest : seen));
  }, [loaded, visible, newest]);
  return { ...players, chat, unread: visible || seenId === null ? 0 : unreadCount(chat.messages, seenId, username, players.hidden) };
}
