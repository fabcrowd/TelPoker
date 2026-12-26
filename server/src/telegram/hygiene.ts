// Keeps the group clean of what spammers send. Of a person who is not an admin only text and photos may stay, and those only
// without foreign links, other bots, forwards or quotes of other chats; every other kind of message is removed, also one
// this code has never heard of. An unknown field beside text or a photo is not a reason to delete: Telegram adds fields to
// ordinary messages without notice, and deleting on one would empty the group. Its name is logged once instead. Floods are
// muted. A text that reads like a scam (scam.ts) is reported to the admins and stays. Nothing of a message is stored or
// logged.
import type { Composer, Context } from "grammy";
import type { Logger } from "../bot/log";
import type { Directory } from "./admins";
import type { Clock } from "./clock";
import { attempt } from "./errors";
import { createFlood, MUTE_SECONDS } from "./flood";
import type { AnswerLimit } from "./limits";
import { isAllowedLink, linksIn, mentionsAnotherBot, type Entity } from "./links";
import type { Notify } from "./notices";
import { MUTED } from "./permissions";
import type { OnScam } from "./scamguard";
import { FLOOD_NOTICE, LINK_NOTICE } from "./texts";

const NOTICE_GAP_MS = 60_000;
const MAX_PEOPLE = 5_000;
const MAX_UNKNOWN_FIELDS = 50;

/** The kinds of message a member may send. Must match the group's permissions: text and photos. */
const ALLOWED_KINDS = ["text", "photo"] as const;
/** What may come with them. */
const ALLOWED_PARTS: ReadonlySet<string> = new Set([...ALLOWED_KINDS, "entities", "caption", "caption_entities", "show_caption_above_media", "has_media_spoiler", "media_group_id"]);
/** Every other kind of content known today. One of these beside text or a photo still removes the message. */
const OTHER_KINDS: ReadonlySet<string> = new Set([
  "animation", "audio", "document", "paid_media", "sticker", "story", "video", "video_note", "voice", "live_photo", "checklist",
  "contact", "dice", "game", "gift", "unique_gift", "giveaway", "giveaway_winners", "invoice", "location", "poll", "venue",
  "rich_message", "web_app_data", "passport_data", "suggested_post_info", "reply_markup", "widget",
]);
/** Fields that say where a message is from and what it answers, not what it holds. The rules below judge some of them. */
const ENVELOPE: ReadonlySet<string> = new Set([
  "message_id", "message_thread_id", "is_topic_message", "direct_messages_topic", "date", "edit_date", "chat", "from", "sender_chat",
  "sender_tag", "sender_boost_count", "author_signature", "forward_origin", "is_automatic_forward", "reply_to_message", "reply_to_story",
  "reply_to_checklist_task_id", "reply_to_poll_option_id", "external_reply", "quote", "via_bot", "has_protected_content",
  "is_from_offline", "is_paid_post", "paid_star_count", "effect_id", "link_preview_options", "receiver_user", "ephemeral_message_id",
  "guest_query_id", "business_connection_id", "sender_business_bot", "guest_bot_caller_user", "guest_bot_caller_chat",
]);
/** What Telegram writes itself: joins, leaves, pins and the like. Left alone. */
const SERVICE: ReadonlySet<string> = new Set([
  "new_chat_members", "new_chat_member", "new_chat_participant", "left_chat_member", "left_chat_participant", "new_chat_title", "new_chat_photo", "delete_chat_photo", "group_chat_created",
  "supergroup_chat_created", "channel_chat_created", "message_auto_delete_timer_changed", "migrate_to_chat_id",
  "migrate_from_chat_id", "pinned_message", "proximity_alert_triggered", "boost_added", "chat_background_set",
  "forum_topic_created", "forum_topic_edited", "forum_topic_closed", "forum_topic_reopened", "general_forum_topic_hidden",
  "general_forum_topic_unhidden", "giveaway_created", "giveaway_completed", "video_chat_scheduled", "video_chat_started",
  "video_chat_ended", "video_chat_participants_invited", "write_access_allowed", "users_shared", "chat_shared",
  "successful_payment", "refunded_payment", "managed_bot_created", "chat_owner_left", "chat_owner_changed",
  "community_chat_added", "community_chat_joined", "community_chat_removed", "paid_message_price_changed",
  "paid_messages_waived", "direct_message_price_changed", "poll_option_added", "poll_option_deleted", "checklist_tasks_done",
  "checklist_tasks_added", "suggested_post_approved", "suggested_post_approval_failed", "suggested_post_declined",
  "suggested_post_paid", "suggested_post_refunded", "gift_upgrade_sent", "connected_website", "ton_wallet_transfer",
]);
/** Every field of a message that is placed; a test holds grammY's type against them. */
export const FIELD_SETS: readonly ReadonlySet<string>[] = [ALLOWED_PARTS, ENVELOPE, SERVICE, OTHER_KINDS];

export interface HygieneDeps {
  groupId: number;
  hosts: ReadonlySet<string>;
  directory: Directory;
  notify: Notify;
  limit: AnswerLimit;
  onScam: OnScam;
  clock: Clock;
  log: Logger;
}

export function registerHygiene(bot: Composer<Context>, { groupId, hosts, directory, notify, limit, onScam, clock, log }: HygieneDeps): void {
  const flood = createFlood(clock);
  const noticed = new Map<number, number>();
  const unknownFields = new Set<string>();

  bot.on(["message", "edited_message"], async (ctx, next) => {
    const message = ctx.msg;
    if (message.chat.id !== groupId || message.is_automatic_forward) return next();
    const held = Object.entries(message).flatMap(([key, value]) => (value === undefined || ENVELOPE.has(key) ? [] : [key]));
    // Telegram writes service messages itself, and a member cannot put words into one. One service field is enough: Telegram
    // sends old names beside new ones and may add more.
    if (held.some((key) => SERVICE.has(key))) return next();
    const channel = message.sender_chat;
    // The group itself is an anonymous admin.
    if (channel && (channel.id === groupId || channel.id === (await directory.linkedChannel(groupId)))) return next();
    const admins = await directory.admins(groupId);
    const senderId = channel?.id ?? message.from?.id;
    if (admins === null || senderId === undefined || (!channel && admins.has(senderId))) return next();

    // A channel cannot be restricted, and its messages are deleted anyway.
    const flooding = channel || ctx.editedMessage ? "ok" : flood.hit(senderId, message.media_group_id);
    if (flooding === "flood") {
      const until = Math.floor(clock.now() / 1000) + MUTE_SECONDS;
      if (await attempt(log, "a flooding person could not be muted", () => ctx.api.restrictChatMember(groupId, senderId, MUTED, { until_date: until }))) {
        if (limit.admitNotice(groupId)) await notify(groupId, FLOOD_NOTICE);
      }
    }

    const botUsername = ctx.me.username ?? "-";
    const rules = { hosts, botUsername, groupUsername: "username" in message.chat ? (message.chat.username ?? null) : null, groupId };
    const texts: [string, readonly Entity[]][] = [
      [message.text ?? "", message.entities ?? []],
      [message.caption ?? "", message.caption_entities ?? []],
    ];
    const preview = message.link_preview_options?.url;
    const links = [...texts.flatMap(([text, entities]) => linksIn(text, entities)), ...(preview ? [preview] : [])];
    const unwanted =
      channel !== undefined ||
      message.forward_origin !== undefined ||
      message.via_bot !== undefined ||
      !ALLOWED_KINDS.some((kind) => message[kind] !== undefined) ||
      held.some((key) => OTHER_KINDS.has(key)) ||
      // A reply that quotes another chat carries that chat's words into this one.
      (message.external_reply !== undefined && message.external_reply.chat?.id !== groupId) ||
      texts.some(([text, entities]) => mentionsAnotherBot(text, entities, botUsername)) ||
      links.some((link) => !isAllowedLink(link, rules));
    for (const key of held) {
      if (ALLOWED_PARTS.has(key) || OTHER_KINDS.has(key) || SERVICE.has(key) || unknownFields.has(key) || unknownFields.size >= MAX_UNKNOWN_FIELDS) continue;
      unknownFields.add(key);
      log.warn({ field: key.slice(0, 40) }, "a message field this bot does not know; add it to hygiene.ts");
    }
    if (unwanted) {
      await attempt(log, "a message could not be deleted", () => ctx.deleteMessage());
      const now = clock.now();
      if (now - (noticed.get(senderId) ?? 0) >= NOTICE_GAP_MS) {
        if (noticed.size >= MAX_PEOPLE) noticed.clear();
        noticed.set(senderId, now);
        if (limit.admitNotice(groupId)) await notify(groupId, LINK_NOTICE);
      }
      return;
    }
    // After the link rules: what they remove needs no second judgement.
    // A command is not judged: "/report he said ..." quotes the scam.
    const said = message.text ?? message.caption ?? "";
    if (message.from !== undefined && !said.startsWith("/")) await onScam(message.from, message.message_id, said, botUsername);
    if (flooding === "ok") await next();
  });
}
