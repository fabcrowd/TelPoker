// Short messages in the group that delete themselves.
import type { Api, InlineKeyboard } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt } from "./errors";

const SHOWN_MS = 30_000;

export type Notify = (chatId: number, text: string, keyboard?: InlineKeyboard) => Promise<void>;

export function createNotify(api: Api, clock: Clock, log: Logger): Notify {
  return async (chatId, text, keyboard) => {
    await attempt(log, "a notice could not be sent", async () => {
      const sent = await api.sendMessage(chatId, text, { link_preview_options: { is_disabled: true }, ...(keyboard ? { reply_markup: keyboard } : {}) });
      clock.setTimeout(() => attempt(log, "a notice could not be deleted", () => api.deleteMessage(chatId, sent.message_id)), SHOWN_MS);
    });
  };
}
