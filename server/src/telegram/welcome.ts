// The welcome in the group when somebody becomes a member, however they got in. Only the newest one stays, and at most one a
// minute is posted: a person who joins inside that minute still has the private welcome only if they came through the join
// check, not if an admin added them. A person on the CAS list of spammers is banned instead of welcomed.
import { InlineKeyboard, type Api, type Composer, type Context } from "grammy";
import type { Logger } from "../bot/log";
import type { CasGuard } from "./casguard";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";
import { mention, WELCOME_LINK } from "./help";
import { inChat } from "./join";
import type { AnswerLimit } from "./limits";
import { SITE_PATHS } from "./sitePaths";
import { groupWelcomeText, HOW_TO_PLAY, PLAY_NOW } from "./texts";

export const WELCOME_GAP_MS = 60_000;
/** Older welcomes kept for another try at deleting them. */
const MAX_KEPT = 5;

export interface WelcomeDeps {
  groupId: number;
  webOrigin: string;
  api: Api;
  limit: AnswerLimit;
  guard: CasGuard;
  clock: Clock;
  /** Takes over the posting, so that the update loop does not wait for it. */
  detach: (work: Promise<void>) => void;
  log: Logger;
}

/** Register before the join check, which hands a `chat_member` update to nobody after it. */
export function registerWelcome(bot: Composer<Context>, { groupId, webOrigin, api, limit, guard, clock, detach, log }: WelcomeDeps): void {
  let postedAt: number | null = null;
  /** The welcomes still in the group, the newest last. */
  let shown: number[] = [];

  const post = async (user: NonNullable<Context["from"]>): Promise<void> => {
    const now = clock.now();
    if ((postedAt !== null && now - postedAt < WELCOME_GAP_MS) || !limit.admitNotice(groupId)) return;
    postedAt = now;
    // A send that fails is dropped: Telegram may have posted it and lost the reply.
    await attempt(log, "a welcome could not be sent", async () => {
      const sent = await api.sendMessage(groupId, groupWelcomeText(mention(user), webOrigin), {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().text(HOW_TO_PLAY, `p:${WELCOME_LINK}`).url(PLAY_NOW, `${webOrigin}${SITE_PATHS.home}`),
      });
      // Message ids grow, so the highest is the newest, whichever send resolved last.
      const all = [...shown, sent.message_id].sort((a, b) => a - b);
      const older = all.slice(0, -1);
      shown = all.slice(-1);
      const left: number[] = [];
      for (const id of older) if (!(await attempt(log, "an old welcome could not be deleted", () => api.deleteMessage(groupId, id)))) left.push(id);
      shown = [...left, ...shown].sort((a, b) => a - b).slice(-MAX_KEPT);
    });
  };

  bot.on("chat_member", async (ctx, next) => {
    // The join check first: nothing here may hold it up or change it.
    await next();
    const { chat, old_chat_member: before, new_chat_member: after } = ctx.chatMember;
    if (chat.id !== groupId || inChat(before) || !inChat(after) || after.user.is_bot) return;
    detach(
      (async () => {
        // Nobody who is being banned is welcomed. The join check above does not wait for this.
        if (!(await guard.judge(after.user))) await post(after.user);
      })().catch((error: unknown) => log.error(describeError(error), "a new member could not be handled")),
    );
  });
}
