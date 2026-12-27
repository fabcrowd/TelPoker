// The chat of the site (PLAN 3.11): the Global room and a room for each table. HTTP types, the channel's events and the rule
// for a message's text. Messages are public and off chain. They show the username, never the wallet address.
import type { CountryCode } from "../identity/countries.js";
import type { PublicTableState } from "./table.js";

export const CHAT_WS_PATH = "/ws/chat";
/** In code points, the way Postgres counts. */
export const CHAT_MAX_LENGTH = 200;
/** How many messages a page starts with, and the most it keeps. */
export const CHAT_HISTORY = 50;

export interface ChatMessageView {
  /** Goes up with every message, so sorting by it gives the order. */
  id: number;
  username: string;
  country: CountryCode;
  /** A house bot, labeled wherever its name is shown. */
  bot: boolean;
  text: string;
  /** ISO 8601. */
  sentAt: string;
  /** The table whose room it was written in. Absent: the Global room. */
  table?: number;
}

/** Whether the player has a seat at the table, or one held or being bought for them: who may write in the table's room. */
export function holdsSeat(state: Pick<PublicTableState, "seats" | "holds" | "pending">, username: string): boolean {
  const theirs = (s: { username: string }): boolean => s.username === username;
  return state.seats.some(theirs) || (state.holds ?? []).some(theirs) || state.pending.some((p) => p.kind === "buyIn" && theirs(p));
}

/** Whether the caller may write, and if not, why. */
export type ChatStanding = "ok" | "signed-out" | "no-profile" | "muted" | "blocked";

/** GET /api/chat: the Global room, or with `?table=3` the room of that table. */
export interface ChatView {
  /** The table whose room this is. Absent: the Global room. */
  table?: number;
  /** Oldest first. */
  messages: ChatMessageView[];
  /** Open chat connections: pages, not people. */
  connected: number;
  you: ChatStanding;
  /** The caller may take messages down. */
  moderator: boolean;
  wsUrl: string;
}

/** "remove" takes one message down; "mute" also takes down all others of its author and stops them from writing for a day. */
export const CHAT_MODERATIONS = ["remove", "mute"] as const;
export type ChatModeration = (typeof CHAT_MODERATIONS)[number];

/** What the channel sends. It accepts nothing. */
export type ChatEvent =
  | { type: "message"; message: ChatMessageView }
  | { type: "removed"; ids: number[] }
  | { type: "connected"; count: number };

export type ChatTextCheck = { ok: true; text: string } | { ok: false; reason: "empty" | "too-long" | "link"; message: string };

/** Marks stacked on one letter beyond this run over the lines around the message. */
const MAX_STACKED_MARKS = 3;
const STACKED_MARKS = new RegExp(`(\\p{M}{${MAX_STACKED_MARKS}})\\p{M}+`, "gu");
/**
 * Characters that draw nothing: they reorder text, hide in it, or make a blank message (Hangul fillers, the braille blank).
 * The joiner U+200D and the emoji selector U+FE0F stay, because emoji are built with them.
 */
const INVISIBLE = /(?![\u200D\uFE0F])[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\u2800]/gu;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;
/** Fake "claim" and "support" links are the usual way to rob players in a crypto chat, so the common forms of a site's address are refused. No rule catches "dot com". */
const LINK = /[a-z][a-z0-9+.-]*:\/\/|\bwww\.|[\p{L}\p{N}-]\.(?:com|net|org|io|xyz|app|dev|info|site|online|top|finance|link|click|live|shop|ru|cc|eth|co|me|ai|vip|pro|gift|gifts|club|fun|icu|network|cash|store|tech|cloud|support|claims|uk|ly)(?![\p{L}\p{N}])|[\p{L}\p{N}-]\.\p{L}{2,}\//iu;

/** Cleans a message and decides whether it may be sent. The page and the server use the same rule; the server's answer counts. */
export function checkChatText(raw: string): ChatTextCheck {
  const text = raw
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .replace(STACKED_MARKS, "$1")
    .trim();
  if (!VISIBLE.test(text)) return { ok: false, reason: "empty", message: "Write something first." };
  if ([...text].length > CHAT_MAX_LENGTH) return { ok: false, reason: "too-long", message: `Keep it to ${CHAT_MAX_LENGTH} characters.` };
  // Looked for without the characters that may sit unseen inside a name, and with the ideographic full stop as the dot browsers take it for.
  if (LINK.test(text.replace(/[\u200D\uFE0F\p{M}]/gu, "").replaceAll("\u3002", "."))) return { ok: false, reason: "link", message: "Links are not allowed in the chat." };
  return { ok: true, text };
}
