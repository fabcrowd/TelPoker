// What is set at Telegram when the process starts. Every call may be repeated.
import type { Api } from "grammy";
import { createLogger, type Logger } from "../bot/log";
import type { TelegramEnv } from "./env";
import { attempt } from "./errors";
import { ADMIN_COMMANDS } from "./moderation";
import { BOT_DESCRIPTION, BOT_SHORT_DESCRIPTION } from "./texts";

/** chat_member and chat_join_request are only sent to a bot that asks for them by name. */
export const ALLOWED_UPDATES = ["message", "edited_message", "callback_query", "chat_member", "chat_join_request", "my_chat_member"] as const;

const COMMANDS = [
  { command: "start", description: "What this bot does" },
  { command: "help", description: "Help topics" },
  { command: "faq", description: "Common questions" },
  { command: "tables", description: "Open tables" },
  { command: "status", description: "Is the room up" },
  { command: "chips", description: "How to get test chips (no value)" },
  { command: "network", description: "Network values for your wallet" },
  { command: "top", description: "Leaderboard of the last 7 days" },
  { command: "player", description: "A player's public numbers" },
  { command: "rules", description: "Group rules" },
  { command: "scam", description: "How to stay safe" },
  { command: "site", description: "Links to the site" },
];
const REPORT = { command: "report", description: "Reply to a message to report it" };

export async function configureBot(api: Api, env: TelegramEnv, log: Logger = createLogger()): Promise<void> {
  const inGroups = env.groupId !== null && env.adminChatId !== null ? [...COMMANDS, REPORT] : COMMANDS;
  await attempt(log, "the private commands could not be set", () => api.setMyCommands(COMMANDS, { scope: { type: "all_private_chats" } }));
  await attempt(log, "the group commands could not be set", () => api.setMyCommands(inGroups, { scope: { type: "all_group_chats" } }));
  // Seen by the group's admins only; for them this list takes the place of the one above.
  const { groupId } = env;
  if (groupId !== null) {
    await attempt(log, "the admin commands could not be set", () => api.setMyCommands([...inGroups, ...ADMIN_COMMANDS], { scope: { type: "chat_administrators", chat_id: groupId } }));
  }
  await attempt(log, "the description could not be set", () => api.setMyDescription(BOT_DESCRIPTION));
  await attempt(log, "the short description could not be set", () => api.setMyShortDescription(BOT_SHORT_DESCRIPTION));
}
