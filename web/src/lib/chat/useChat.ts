"use client";

import type { ChatEvent, ChatMessageView, ChatModeration, ChatStanding, ChatView } from "@telcoinpoker/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api";
import { reconnectDelayMs } from "../backoff";
import { addMessages } from "./room";

const NOT_FOUND = 404;
const BAD_REQUEST = 400;
/** A page hidden this long may have slept or changed network, so its socket is not trusted when it comes back. */
export const HIDDEN_RELOAD_MS = 30_000;
/** A request on a dead connection can hang for minutes, so a history load gives up and counts as a loss. */
export const HISTORY_TIMEOUT_MS = 10_000;

export interface Chat {
  /** "off": this server has no chat, so nothing of it is shown. */
  phase: "loading" | "on" | "off";
  live: boolean;
  messages: ChatMessageView[];
  /** The highest id a history load brought: nothing up to it is news. */
  historyTop: number;
  /** Open chat pages, this one included. */
  connected: number;
  you: ChatStanding;
  moderator: boolean;
  /** The table whose room came with the Global one. Null or absent: there is only Global. */
  table?: number | null;
  /** Null when it was sent, or the reason it was not. Without a table the message goes to Global. */
  send: (text: string, table?: number) => Promise<string | null>;
  moderate: (id: number, action: ChatModeration) => Promise<string | null>;
}

interface Room {
  phase: Chat["phase"];
  live: boolean;
  messages: ChatMessageView[];
  historyTop: number;
  connected: number;
  you: ChatStanding;
  moderator: boolean;
  table: number | null;
}

const EMPTY: Room = { phase: "loading", live: false, messages: [], historyTop: 0, connected: 0, you: "signed-out", moderator: false, table: null };

const reasonOf = (error: unknown): string => (error instanceof ApiError ? error.message : "That did not work. Try again.");

/** Null when the server has no chat. Only the API's own "not found" counts, as in lib/lobby/load.ts; every other failure is thrown. */
async function loadChat(): Promise<ChatView | null> {
  try {
    const { data } = await apiRequest<ChatView>("/api/chat", { timeoutMs: HISTORY_TIMEOUT_MS });
    return Array.isArray(data.messages) ? data : null;
  } catch (error) {
    if (error instanceof ApiError && error.status === NOT_FOUND && error.code === "NOT_FOUND") return null;
    throw error;
  }
}

/** The history of one table's room. Null where the server has none for it: the service is off, or too old to know of table rooms. */
async function loadTableRoom(table: number): Promise<ChatView | null> {
  try {
    const { data } = await apiRequest<ChatView>(`/api/chat?table=${table}`, { timeoutMs: HISTORY_TIMEOUT_MS });
    return data.table === table && Array.isArray(data.messages) ? data : null;
  } catch (error) {
    if (error instanceof ApiError && (error.status === BAD_REQUEST || error.status === NOT_FOUND)) return null;
    throw error;
  }
}

/** The channel that also carries the table's room. */
function channelOf(wsUrl: string, table: number): string {
  const url = new URL(wsUrl);
  url.searchParams.set("table", String(table));
  return url.toString();
}

/** The chat room: its last messages, then every new one as it comes. `identity` is the signed-in player; a change asks the server again who may write.
 * With `tableId` the table's room comes too, in the same list: each of its messages carries `table`. */
export function useChat(identity: string | null, tableId?: number): Chat {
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
    /** Only the newest history load counts: an older one that answers late neither writes nor connects. */
    let latest = 0;
    let off = false;
    let hiddenSince: number | null = document.visibilityState === "hidden" ? Date.now() : null;

    /** The server's list replaces the page's, so a message taken down while the page was offline goes too. */
    const refresh = async (): Promise<ChatView | null> => {
      const turn = ++latest;
      arrived.current = [];
      let view: ChatView | null;
      let room: ChatView | null;
      try {
        [view, room] = await Promise.all([loadChat(), tableId === undefined ? null : loadTableRoom(tableId)]);
      } catch (error) {
        if (turn !== latest) return null;
        throw error;
      }
      if (stopped || turn !== latest) return null;
      const late = arrived.current ?? [];
      arrived.current = null;
      if (view === null) {
        off = true;
        setRoom({ ...EMPTY, phase: "off" });
        return null;
      }
      const history = room === null ? view.messages : [...view.messages, ...room.messages];
      const messages = addMessages(history, late).filter((m) => !removed.current.has(m.id));
      const top = Math.max(0, ...history.map((m) => m.id));
      const table = room === null ? null : (tableId ?? null);
      setRoom((r) => ({ ...r, phase: "on", messages, historyTop: Math.max(r.historyTop, top), connected: view.connected, you: view.you, moderator: view.moderator, table }));
      return table === null ? view : { ...view, wsUrl: channelOf(view.wsUrl, table) };
    };
    /** Closes the socket on purpose: it stops being the current one first, so its close is not taken for a loss. */
    const discard = (): void => {
      const old = socket;
      socket = null;
      old?.close();
    };
    const retry = (): void => {
      if (stopped) return;
      failures += 1;
      setRoom((r) => ({ ...r, live: false }));
      clearTimeout(timer);
      timer = setTimeout(() => void start(), reconnectDelayMs(failures));
    };
    const start = async (): Promise<void> => {
      try {
        const view = await refresh();
        // The socket in use goes only now, with its replacement ready to open.
        if (view !== null) {
          discard();
          clearTimeout(timer);
          connect(view.wsUrl);
        } else if (off) discard();
      } catch {
        discard();
        retry();
      }
    };
    const connect = (url: string): void => {
      const current = new WebSocket(url);
      socket = current;
      current.onopen = () => {
        if (stopped || current !== socket) return;
        setRoom((r) => ({ ...r, live: true }));
        // Once more: a message sent between the first load and this moment reached neither. On a failure the close handler starts over.
        refresh().catch(() => current.close());
      };
      current.onmessage = (event) => {
        if (stopped || current !== socket) return;
        // Only a channel that delivers counts as working: a full server opens it and closes it at once.
        failures = 0;
        const message = JSON.parse(String(event.data)) as ChatEvent;
        if (message.type === "message") add(message.message);
        else if (message.type === "removed") drop(message.ids);
        else setRoom((r) => ({ ...r, connected: message.count }));
      };
      // A replaced socket's close is not a loss.
      current.onclose = () => {
        if (current === socket) retry();
      };
    };

    /** A dead socket may never say it closed, so it is replaced without asking. `live` stays as it is: a loss shows only if this fails. */
    const reload = (): void => {
      if (off) return;
      clearTimeout(timer);
      void start();
    };
    const onVisibility = (): void => {
      if (document.visibilityState !== "visible") {
        hiddenSince ??= Date.now();
        return;
      }
      if (hiddenSince !== null && Date.now() - hiddenSince >= HIDDEN_RELOAD_MS) reload();
      hiddenSince = null;
    };

    void start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", reload);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", reload);
      socket?.close();
    };
  }, [identity, tableId, add, drop]);

  const send = useCallback(
    async (text: string, table?: number): Promise<string | null> => {
      try {
        // The answer shows the message at once, also while the channel is down.
        add((await apiRequest<ChatMessageView>("/api/chat", { method: "POST", body: table === undefined ? { text } : { text, table } })).data);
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
