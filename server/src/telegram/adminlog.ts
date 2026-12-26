// One-line reports to the admins' chat. Lines the bot writes on its own are capped, so that nobody can flood that chat by
// setting the bot off again and again. Answers to an admin's own command are never held back.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt } from "./errors";

export const AUTOMATIC_PER_MINUTE = 20;
const HELD_BACK = "More happened than is shown here: further lines are held back for up to a minute.";

export interface AdminLog {
  /** A line that is always sent. */
  say(text: string): Promise<void>;
  /** Room for one automatic line, which the caller then `say`s. False: it is held back. */
  take(): Promise<boolean>;
  /** An automatic line. */
  tell(text: string): Promise<void>;
}

export function createAdminLog(api: Api, adminChatId: number | null, clock: Clock, log: Logger): AdminLog {
  let taken: number[] = [];
  let saidHeld = false;

  const say = async (text: string): Promise<void> => {
    if (adminChatId === null) return;
    await attempt(log, "the admins could not be told", () => api.sendMessage(adminChatId, text, { link_preview_options: { is_disabled: true } }));
  };
  const take = async (): Promise<boolean> => {
    if (adminChatId === null) return false;
    const now = clock.now();
    taken = taken.filter((at) => now - at < 60_000);
    if (taken.length < AUTOMATIC_PER_MINUTE) {
      taken.push(now);
      saidHeld = false;
      return true;
    }
    if (!saidHeld) {
      saidHeld = true;
      await say(HELD_BACK);
    }
    return false;
  };
  return { say, take, tell: async (text) => void ((await take()) && (await say(text))) };
}
