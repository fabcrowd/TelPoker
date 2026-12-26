// /report as a reply: the reported message is copied to the admins, with who reported it.
import type { Composer, Context } from "grammy";
import type { Logger } from "../bot/log";
import { safeName } from "./challenge";
import { attempt } from "./errors";
import type { AnswerLimit } from "./limits";
import type { Notify } from "./notices";

export interface ReportDeps {
  groupId: number;
  adminChatId: number;
  notify: Notify;
  limit: AnswerLimit;
  log: Logger;
}

export function registerReport(bot: Composer<Context>, { groupId, adminChatId, notify, limit, log }: ReportDeps): void {
  bot.command("report", async (ctx, next) => {
    if (ctx.chat.id !== groupId) return next();
    // A report always reaches the admins; only what the bot says back in the group is limited.
    const answer = async (text: string): Promise<void> => {
      if (limit.admit(ctx.chat, ctx.from?.id ?? 0)) await notify(groupId, text);
    };
    const reported = ctx.msg.reply_to_message;
    // In a group with topics every message "replies" to its topic's first one.
    if (reported === undefined || reported.forum_topic_created !== undefined) {
      await answer("Reply to the message you want to report, and send /report.");
      return;
    }
    // Names are cleaned: a name can be written to read as a link.
    const name = (who: { id: number; first_name?: string; title?: string } | undefined): string => (who ? `${safeName(who.first_name ?? who.title ?? "")} (${who.id})` : "unknown");
    const copied = await attempt(log, "a report could not be sent", async () => {
      await ctx.api.copyMessage(adminChatId, groupId, reported.message_id);
      await ctx.api.sendMessage(adminChatId, `Report from ${name(ctx.msg.sender_chat ?? ctx.from)} about a message of ${name(reported.sender_chat ?? reported.from)}.`, {
        link_preview_options: { is_disabled: true },
      });
    });
    await attempt(log, "a report command could not be deleted", () => ctx.deleteMessage());
    await answer(copied ? "Thank you. The admins have the report." : "The report could not be sent. Please tell an admin.");
  });
}
