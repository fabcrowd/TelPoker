// One-line reports to the admins' chat. Lines the bot writes on its own are capped, so that nobody can flood that chat by
// setting the bot off again and again. Answers to an admin's own command are never held back.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt } from "./errors";

export const AUTOMATIC_PER_MINUTE = 20;
const HELD_BACK = "More happened than is shown here: some reports are being held back.";

export interface AdminLog {
  /** A line that is always sent. */
  say(text: string): Promise<void>;
  /** Room for automatic messages (a line, a copy), which the caller then sends. False: they are held back. */
  take(count?: number): Promise<boolean>;
  /** An automatic line. */
  tell(text: string): Promise<void>;
}

export function createAdminLog(api: Api, adminChatId: number | null, clock: Clock, log: Logger): AdminLog {
  /** When each automatic message of the last minute went out, the held-back line included. */
  let taken: number[] = [];
  let heldAt = -Infinity;

  const say = async (text: string): Promise<void> => {
    if (adminChatId === null) return;
    await attempt(log, "the admins could not be told", () => api.sendMessage(adminChatId, text, { link_preview_options: { is_disabled: true } }));
  };
  const take = async (count = 1): Promise<boolean> => {
    if (adminChatId === null) return false;
    const now = clock.now();
    taken = taken.filter((at) => now - at < 60_000);
    if (taken.length + count <= AUTOMATIC_PER_MINUTE) {
      for (let i = 0; i < count; i++) taken.push(now);
      return true;
    }
    if (now - heldAt >= 60_000) {
      heldAt = now;
      taken.push(now);
      await say(HELD_BACK);
    }
    return false;
  };
  return { say, take, tell: async (text) => void ((await take()) && (await say(text))) };
}
