// The admins' commands, in the served group. Who calls is asked of Telegram each time, never taken from the 5-minute list,
// so that a removed admin loses them at once. Nobody else gets an answer.
import type { Api, CommandContext, Composer, Context } from "grammy";
import type { Logger } from "../bot/log";
import type { AdminLog } from "./adminlog";
import type { CasGuard } from "./casguard";
import { safeName } from "./challenge";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";
import { mention } from "./help";
import { escapeHtml } from "./html";
import type { AnswerLimit } from "./limits";
import type { Notify } from "./notices";
import { MUTED } from "./permissions";
import type { Raid } from "./raid";
import { WARN_LIMIT, type Warnings } from "./warnings";

export const ADMIN_COMMANDS = [
  { command: "warn", description: "Reply: warn (3 in 7 days mute for 24 h)" },
  { command: "unwarn", description: "Reply: take a warning back" },
  { command: "warns", description: "Reply: count the warnings" },
  { command: "mute", description: "Reply: mute, e.g. /mute 10m, 2h, 3d" },
  { command: "unmute", description: "Reply: lift a mute" },
  { command: "kick", description: "Reply: remove; they may ask again" },
  { command: "ban", description: "Reply: ban and delete their messages" },
  { command: "unban", description: "Lift a ban: /unban <id>" },
  { command: "del", description: "Reply: delete that message" },
  { command: "raid", description: "/raid on or /raid off" },
];
const NAMES = ADMIN_COMMANDS.map((c) => c.command);

const UNITS: Record<string, number> = { m: 60, h: 3_600, d: 86_400 };
const DEFAULT_MUTE_SECONDS = 3_600;
const MAX_MUTE_SECONDS = 365 * 86_400;
const BAD_TIME = "Give the time as 10m, 2h or 3d, from 1 minute to 365 days.";
const REPLY = "Reply to a message of that person.";

export interface ModerationDeps {
  groupId: number;
  adminLog: AdminLog;
  warnings: Warnings;
  guard: CasGuard;
  raid: Raid;
  notify: Notify;
  limit: AnswerLimit;
  clock: Clock;
  log: Logger;
}

type User = NonNullable<Context["from"]>;
type ChatMember = Awaited<ReturnType<Api["getChatMember"]>>;

interface Target {
  user: User;
  /** What follows the person in the command: the time and the reason. */
  words: string[];
}

/** A reason as it is repeated: letters, digits and spaces only, so that it carries no link and no mention. */
function cleanReason(words: string[]): string {
  const clean = words
    .join(" ")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(clean).slice(0, 100).join("").trim();
}

const named = (user: { id: number; first_name: string }): string => `${safeName(user.first_name)} (${user.id})`;

export function registerModeration(bot: Composer<Context>, { groupId, adminLog, warnings, guard, raid, notify, limit, clock, log }: ModerationDeps): void {
  const say = async (text: string): Promise<void> => {
    if (limit.admitNotice(groupId)) await notify(groupId, text, undefined, "HTML");
  };
  const member = async (ctx: Context, userId: number): Promise<ChatMember | null> => {
    try {
      return await ctx.api.getChatMember(groupId, userId);
    } catch (error) {
      log.warn(describeError(error), "a member could not be read");
      return null;
    }
  };

  /** The person a command names, or what to say instead. */
  const target = async (ctx: CommandContext<Context>): Promise<Target | string> => {
    const { text, entities = [], reply_to_message: replied } = ctx.msg;
    const start = entities[0]?.length ?? 0;
    let rest = text.slice(start);
    let user: User | undefined;
    // In a group with topics every message "replies" to its topic's first one.
    if (replied !== undefined && replied.forum_topic_created === undefined) {
      if (replied.sender_chat !== undefined) return "That message was sent in a chat's name, not a person's.";
      user = replied.from;
    } else {
      const pointed = entities.find((e) => e.type === "text_mention");
      if (pointed?.type === "text_mention") {
        user = pointed.user;
        rest = text.slice(start, pointed.offset) + text.slice(pointed.offset + pointed.length);
      } else {
        const id = /^\s*([1-9][0-9]{0,15})(?:\s|$)/.exec(rest);
        if (id === null) return REPLY;
        rest = rest.slice(id[0].length);
        const found = await member(ctx, Number(id[1]));
        if (found === null) return "That person's status cannot be read, so nothing was done.";
        user = found.user;
      }
    }
    return user === undefined ? REPLY : { user, words: rest.split(/\s+/).filter(Boolean) };
  };

  /** Carries the command out and says how it went. Null: it was explained instead. */
  const run = async (ctx: CommandContext<Context>, command: string, { user, words }: Target, status: ChatMember["status"]): Promise<{ done: boolean; did: string; notice: string; reason: string[] } | null> => {
    const who = mention(user);
    const act = (call: () => Promise<unknown>): Promise<boolean> => attempt(log, "an admin's command could not be carried out", call);
    const result = (done: boolean, notice: string, did = `/${command}`, reason = words) => ({ done, did, notice: done ? notice : `/${command} did not work for ${who}.`, reason });
    const ban = () => ctx.api.banChatMember(groupId, user.id, { revoke_messages: true });
    switch (command) {
      case "warn": {
        const { count, mute } = await warnings.warn(user.id);
        const notice = mute === "done" ? `${who} has ${WARN_LIMIT} warnings and is muted for 24 hours.` : `${who} has a warning (${count} of ${WARN_LIMIT}).`;
        return { done: mute !== "failed", did: `/warn (${count} of ${WARN_LIMIT}${mute === "done" ? ", muted 24 h" : ""})`, notice: mute === "failed" ? `The mute of ${who} did not work.` : notice, reason: words };
      }
      case "unwarn": {
        const count = warnings.unwarn(user.id);
        return result(true, `${who} now has ${count} of ${WARN_LIMIT} warnings.`, `/unwarn (${count} of ${WARN_LIMIT} left)`);
      }
      case "warns": {
        const count = warnings.count(user.id);
        return result(true, `${who} has ${count} of ${WARN_LIMIT} warnings.`, `/warns (${count} of ${WARN_LIMIT})`);
      }
      case "mute": {
        const [first = "", ...others] = words;
        let seconds = DEFAULT_MUTE_SECONDS;
        let reason = words;
        // What starts with a digit is meant as a time.
        if (/^[0-9]/.test(first)) {
          const time = /^([0-9]{1,9})([mhd])$/i.exec(first);
          seconds = time === null ? 0 : Number(time[1]) * (UNITS[(time[2] as string).toLowerCase()] as number);
          if (seconds < 60 || seconds > MAX_MUTE_SECONDS) {
            await say(BAD_TIME);
            return null;
          }
          reason = others;
        }
        const until_date = Math.floor(clock.now() / 1000) + seconds;
        const length = seconds % 86_400 === 0 ? `${seconds / 86_400} d` : seconds % 3_600 === 0 ? `${seconds / 3_600} h` : `${seconds / 60} m`;
        return result(await act(() => ctx.api.restrictChatMember(groupId, user.id, MUTED, { until_date })), `${who} is muted for ${length}.`, `/mute (${length})`, reason);
      }
      case "unmute": {
        const done = await act(async () => {
          // The group's own rules, not every right.
          const chat = await ctx.api.getChat(groupId);
          if (!("permissions" in chat) || chat.permissions === undefined) throw new Error("the group's permissions cannot be read");
          await ctx.api.restrictChatMember(groupId, user.id, chat.permissions, { use_independent_chat_permissions: true });
        });
        return result(done, `${who} may write again.`);
      }
      case "kick": {
        if (status === "kicked") {
          await say(`${who} is banned already.`);
          return null;
        }
        if (!(await act(ban))) return result(false, "");
        // Unbanned right away, so that they may ask to join again.
        const back = await act(() => ctx.api.unbanChatMember(groupId, user.id, { only_if_banned: true }));
        return result(true, back ? `${who} was removed and may ask to join again.` : `${who} was removed, but is still banned.`, back ? "/kick" : `/kick (still banned: /unban ${user.id})`);
      }
      case "ban":
        return result(await act(ban), `${who} is banned.`);
      default: {
        const done = await act(() => ctx.api.unbanChatMember(groupId, user.id, { only_if_banned: true }));
        if (done) guard.exempt(user.id);
        return result(done, `${who} is no longer banned.`);
      }
    }
  };

  bot.command(NAMES, async (ctx, next) => {
    if (ctx.chat.id !== groupId || ctx.msg.is_automatic_forward) return next();
    const command = (ctx.msg.text.slice(1, ctx.msg.entities?.[0]?.length).split("@")[0] as string).toLowerCase();
    const remove = () => attempt(log, "a command could not be deleted", () => ctx.deleteMessage());
    if (ctx.msg.sender_chat?.id === groupId) {
      await remove();
      await say(`To use /${command}, switch "Remain anonymous" off in your admin rights.`);
      return;
    }
    // A channel's post: not a person, so no admin.
    if (ctx.msg.sender_chat !== undefined || ctx.from === undefined) return void (await remove());
    const caller = await member(ctx, ctx.from.id);
    if (caller === null) return;
    const right = command === "del" ? "can_delete_messages" : "can_restrict_members";
    if (caller.status !== "creator" && !(caller.status === "administrator" && caller[right])) return void (await remove());
    await remove();
    const by = named(ctx.from);

    if (command === "raid") {
      const wanted = ctx.match.trim().toLowerCase();
      if (wanted !== "on" && wanted !== "off") return void (await say("Write /raid on or /raid off."));
      raid[wanted]();
      await say(`Raid mode is ${wanted}.`);
      await adminLog.say(`${by}: /raid ${wanted}.`);
      return;
    }

    const replied = ctx.msg.reply_to_message;
    let found: Target | string;
    if (command !== "del") found = await target(ctx);
    else if (replied === undefined || replied.forum_topic_created !== undefined) found = "Reply to the message to delete.";
    // Among these are the anonymous admins. A channel's posts are removed by the group's rules anyway.
    else if (replied.sender_chat !== undefined || replied.from === undefined) found = "That message was sent in a chat's name; delete it by hand.";
    else found = { user: replied.from, words: ctx.match.split(/\s+/).filter(Boolean) };
    if (typeof found === "string") return void (await say(escapeHtml(found)));
    const { user, words } = found;

    if (user.id === ctx.me.id) return void (await say("I do not act on myself."));
    const current = await member(ctx, user.id);
    if (current === null) return void (await say("That person's status cannot be read, so nothing was done."));
    if (current.status === "creator" || current.status === "administrator") return void (await say(`${mention(user)} is an admin, so nothing was done.`));

    let outcome;
    if (command === "del") {
      const done = await attempt(log, "a message could not be deleted", () => ctx.api.deleteMessage(groupId, (replied as { message_id: number }).message_id));
      outcome = { done, did: "/del", notice: done ? `A message of ${mention(user)} was deleted.` : "The message could not be deleted.", reason: words };
    } else outcome = await run(ctx, command, found, current.status);
    if (outcome === null) return;
    await say(outcome.notice);
    const reason = cleanReason(outcome.reason);
    await adminLog.say(`${by}: ${outcome.did} of ${named(user)}. ${outcome.done ? "Done." : "Failed."}${reason ? ` Reason: ${reason}.` : ""}`);
  });
}
