// Who the group's admins are, and which channel is linked to it, asked at most every 5 minutes.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { describeError } from "./errors";

const CACHE_MS = 5 * 60_000;

export interface Directory {
  /** Null while the list has never been read: nothing may then be done to anybody. */
  admins(chatId: number): Promise<ReadonlySet<number> | null>;
  linkedChannel(chatId: number): Promise<number | null>;
}

/** Keeps the last good answer while a new one cannot be had. */
function cached<T>(clock: Clock, log: Logger, read: (chatId: number) => Promise<T>): (chatId: number) => Promise<T | null> {
  const kept = new Map<number, { at: number; value: T }>();
  return async (chatId) => {
    const entry = kept.get(chatId);
    if (entry !== undefined && clock.now() - entry.at < CACHE_MS) return entry.value;
    try {
      const value = await read(chatId);
      kept.set(chatId, { at: clock.now(), value });
      return value;
    } catch (error) {
      log.warn(describeError(error), "the group could not be read");
      return entry?.value ?? null;
    }
  };
}

export function createDirectory(api: Api, clock: Clock, log: Logger): Directory {
  return {
    admins: cached(clock, log, async (chatId) => new Set((await api.getChatAdministrators(chatId)).map((m) => m.user.id))),
    linkedChannel: cached(clock, log, async (chatId) => (await api.getChat(chatId)).linked_chat_id ?? null),
  };
}
