"use client";

import type { ChatEvent, ChatMessageView, ChatModeration, ChatStanding, ChatView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api";
import { reconnectDelayMs } from "../backoff";
import { addMessages } from "./room";

const NOT_FOUND = 404;

export interface Chat {
  /** "off": this server has no chat, so nothing of it is shown. */
  phase: "loading" | "on" | "off";
  live: boolean;
  messages: ChatMessageView[];
  /** Open chat pages, this one included. */
  connected: number;
  you: ChatStanding;
  moderator: boolean;
  /** Null when it was sent, or the reason it was not. */
  send: (text: string) => Promise<string | null>;
  moderate: (id: number, action: ChatModeration) => Promise<string | null>;
}

interface Room {
  phase: Chat["phase"];
  live: boolean;
  messages: ChatMessageView[];
  connected: number;
  you: ChatStanding;
  moderator: boolean;
}

const EMPTY: Room = { phase: "loading", live: false, messages: [], connected: 0, you: "signed-out", moderator: false };

const reasonOf = (error: unknown): string => (error instanceof ApiError ? error.message : "That did not work. Try again.");

/** Null when the server has no chat. Only the API's own "not found" counts, as in lib/lobby/load.ts; every other failure is thrown. */
async function loadChat(): Promise<ChatView | null> {
  try {
    const { data } = await apiRequest<ChatView>("/api/chat");
    return Array.isArray(data.messages) ? data : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === NOT_FOUND && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

/** The chat room: its last messages, then every new one as it comes. `identity` is the signed-in player; a change asks the server again who may write. */
export function useChat(identity: string | null): Chat {
  const [room, setRoom] = useState<Room>(EMPTY);
  /** Messages that arrived while the history was on its way. Null when none is being loaded. */
  const arrived = useRef<ChatMessageView[] | null>(null);
  const removed = useRef(new Set<number>());

  const add = useCallback((message: ChatMessageView): void => {
    if (removed.current.has(message.id)) return;
    arrived.current?.push(message);
    setRoom((r) => ({ ...r, messages: addMessages(r.messages, [message]) }));
  }, []);
  const drop = useCallback((ids: readonly number[]): void => {
    for (const id of ids) removed.current.add(id);
    setRoom((r) => ({ ...r, messages: r.messages.filter((m) => !removed.current.has(m.id)) }));
  }, []);

  useEffect(() => {
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;

    /** The server's list replaces the page's, so a message taken down while the page was offline goes too. */
    const refresh = async (): Promise<ChatView | null> => {
      arrived.current = [];
      const view = await loadChat();
      if (stopped) return null;
      const late = arrived.current ?? [];
      arrived.current = null;
      if (view === null) {
        setRoom({ ...EMPTY, phase: "off" });
        return null;
      }
      const messages = addMessages(view.messages, late).filter((m) => !removed.current.has(m.id));
      setRoom((r) => ({ ...r, phase: "on", messages, connected: view.connected, you: view.you, moderator: view.moderator }));
      return view;
    };
    const retry = (): void => {
      if (stopped) return;
      failures += 1;
      setRoom((r) => ({ ...r, live: false }));
      timer = setTimeout(() => void start(), reconnectDelayMs(failures));
    };
    const start = async (): Promise<void> => {
      try {
        const view = await refresh();
        if (view !== null) connect(view.wsUrl);
      } catch {
        retry();
      }
    };
    const connect = (url: string): void => {
      const current = new WebSocket(url);
      socket = current;
      current.onopen = () => {
        if (stopped) return;
        setRoom((r) => ({ ...r, live: true }));
        // Once more: a message sent between the first load and this moment reached neither. On a failure the close handler starts over.
        refresh().catch(() => current.close());
      };
      current.onmessage = (event) => {
        if (stopped) return;
        // Only a channel that delivers counts as working: a full server opens it and closes it at once.
        failures = 0;
        const message = JSON.parse(String(event.data)) as ChatEvent;
        if (message.type === "message") add(message.message);
        else if (message.type === "removed") drop(message.ids);
        else setRoom((r) => ({ ...r, connected: message.count }));
      };
      current.onclose = retry;
    };

    void start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [identity, add, drop]);

  const send = useCallback(
    async (text: string): Promise<string | null> => {
      try {
        // The answer shows the message at once, also while the channel is down.
        add((await apiRequest<ChatMessageView>("/api/chat", { method: "POST", body: { text } })).data);
        return null;
      } catch (error) {
        return reasonOf(error);
      }
    },
    [add],
  );
  const moderate = useCallback(
    async (id: number, action: ChatModeration): Promise<string | null> => {
      try {
        drop((await apiRequest<{ ids: number[] }>("/api/chat/moderate", { method: "POST", body: { id, action } })).data.ids);
        return null;
      } catch (error) {
        return reasonOf(error);
      }
    },
    [drop],
  );
  return { ...room, send, moderate };
}
