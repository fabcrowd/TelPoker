// Which chats the bot serves. With a group id set it leaves every other group (the admin chat excepted). Without one it
// stays wherever it is added and logs the id, so that the operator can learn it.
import type { Composer, Context } from "grammy";
import type { Logger } from "../bot/log";
import { attempt } from "./errors";

export interface RoomDeps {
  groupId: number | null;
  adminChatId: number | null;
  log: Logger;
}

export function registerRooms(bot: Composer<Context>, { groupId, adminChatId, log }: RoomDeps): void {
  const logged = new Set<number>();

  bot.use(async (ctx, next) => {
    const chat = ctx.chat;
    if (chat === undefined || chat.type === "private") return next();
    if (chat.type === "channel") return;
    const status = ctx.myChatMember?.new_chat_member.status;
    const gone = status === "left" || status === "kicked";
    if (groupId === null) {
      if (!gone && !logged.has(chat.id)) {
        logged.add(chat.id);
        log.info({ chatId: chat.id, title: chat.title }, "added to a group; set TELEGRAM_GROUP_ID to moderate it");
      }
      return next();
    }
    if (chat.id === groupId || chat.id === adminChatId) return next();
    if (!gone) await attempt(log, "another group could not be left", () => ctx.api.leaveChat(chat.id));
  });
}
