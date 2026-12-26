// Short messages in the group that delete themselves.
import type { Api, InlineKeyboard } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt } from "./errors";

export const SHOWN_MS = 30_000;

/** Says whether the notice was posted. With "HTML" the text is markup, and its caller has escaped every name in it. */
export type Notify = (chatId: number, text: string, keyboard?: InlineKeyboard, parseMode?: "HTML") => Promise<boolean>;

export function createNotify(api: Api, clock: Clock, log: Logger): Notify {
  return (chatId, text, keyboard, parseMode) =>
    attempt(log, "a notice could not be sent", async () => {
      const sent = await api.sendMessage(chatId, text, {
        link_preview_options: { is_disabled: true },
        ...(keyboard ? { reply_markup: keyboard } : {}),
        ...(parseMode ? { parse_mode: parseMode } : {}),
      });
      clock.setTimeout(() => attempt(log, "a notice could not be deleted", () => api.deleteMessage(chatId, sent.message_id)), SHOWN_MS);
    });
}
