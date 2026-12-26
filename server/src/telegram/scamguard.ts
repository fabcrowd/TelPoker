// What happens to a scam text: the admins get a copy, the message goes, and it counts as a warning from the bot.
import type { Api, Context } from "grammy";
import type { Logger } from "../bot/log";
import type { AdminLog } from "./adminlog";
import { safeName } from "./challenge";
import { attempt } from "./errors";
import { mention } from "./help";
import type { AnswerLimit } from "./limits";
import type { Notify } from "./notices";
import { WARN_LIMIT, type Warnings } from "./warnings";

export type OnScam = (sender: NonNullable<Context["from"]>, messageId: number) => Promise<void>;

export interface ScamGuardDeps {
  groupId: number;
  adminChatId: number | null;
  api: Api;
  adminLog: AdminLog;
  warnings: Warnings;
  notify: Notify;
  limit: AnswerLimit;
  log: Logger;
}

export function createScamGuard({ groupId, adminChatId, api, adminLog, warnings, notify, limit, log }: ScamGuardDeps): OnScam {
  return async (sender, messageId) => {
    const room = await adminLog.take();
    // Before the delete: afterwards there is nothing to copy.
    const copied = room && adminChatId !== null && (await attempt(log, "a scam could not be copied", () => api.copyMessage(adminChatId, groupId, messageId)));
    const deleted = await attempt(log, "a message could not be deleted", () => api.deleteMessage(groupId, messageId));
    const { count, mute } = await warnings.warn(sender.id);
    const muted = mute === "done" ? " Muted for 24 hours." : mute === "failed" ? " The 24 hour mute failed." : "";
    if (room) {
      const what = deleted ? "was deleted" : "could not be deleted";
      await adminLog.say(`A scam text of ${safeName(sender.first_name)} (${sender.id}) ${what}${copied ? "; the copy is above" : ""}. Warning ${count} of ${WARN_LIMIT}.${muted}`);
    }
    if (deleted && limit.admitNotice(groupId)) {
      await notify(groupId, `${mention(sender)}, a message of yours looked like a scam and was removed. Warning ${count} of ${WARN_LIMIT}.`, undefined, "HTML");
    }
  };
}
