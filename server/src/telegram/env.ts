// The bot process's env (infra/telegram.env.example). No value is ever put in an error message: any of them could be the
// token pasted into the wrong line.
import { ADIRI_PRESET_ENV, loadTelcoinNetwork, type TelcoinNetwork } from "@telcoinpoker/shared";
import { z } from "zod";

export class TelegramEnvError extends Error {
  constructor(key: string, problem: string) {
    super(`Invalid config key ${key}: ${problem}`);
    this.name = "TelegramEnvError";
  }
}

export interface TelegramEnv {
  token: string;
  apiOrigin: string;
  webOrigin: string;
  /** The one group served. Null: help only, no moderation and no join check. */
  groupId: number | null;
  adminChatId: number | null;
  /** Link hosts allowed besides the site, the explorer and the faucet. */
  allowedHosts: string[];
  /** Whether the group hears that a player sat down. Without a group there are no alerts. */
  tableAlerts: boolean;
  /** Whether the group hears of a large pot. Without a group it does not. */
  potAlerts: boolean;
  /** Whether the group gets the week's leaderboard on Mondays. Without a group it does not. */
  weeklyLeaderboard: boolean;
  /** Whether the group gets the day's numbers. Without a group it does not. */
  dailyRecap: boolean;
  /** Whether the group hears of scheduled tables and tournaments. Without a group it does not. */
  events: boolean;
  /** Whether the group hears now and then that a game is going on. Without a group it does not. */
  liveUpdates: boolean;
  /** The CAS key. Null: nobody is checked and nothing is sent to CAS. Secret. */
  casKey: string | null;
  /** People CAS never bans. */
  casAllowed: number[];
  network: TelcoinNetwork;
}

type Env = Record<string, string | undefined>;

const token = z.string().regex(/^\S+$/);
const origin = z.string().refine((value) => {
  const url = URL.canParse(value) ? new URL(value) : null;
  return url !== null && /^https?:$/.test(url.protocol) && url.origin === value.replace(/\/$/, "").toLowerCase();
});
const chatId = z
  .string()
  .regex(/^-?[1-9][0-9]{0,15}$/)
  .transform(Number);
const hosts = z
  .string()
  .transform((value) => value.split(",").map((host) => host.trim().toLowerCase()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)));
const ids = z
  .string()
  .transform((value) => value.split(",").map((id) => id.trim()).filter(Boolean))
  .pipe(z.array(z.string().regex(/^[1-9][0-9]{0,15}$/).transform(Number)));

function optional<T>(env: Env, key: string, schema: z.ZodType<T>, problem: string): T | null {
  const value = env[key]?.trim();
  if (!value) return null;
  const result = schema.safeParse(value);
  if (!result.success) throw new TelegramEnvError(key, problem);
  return result.data;
}

function required<T>(env: Env, key: string, schema: z.ZodType<T>, problem: string): T {
  const value = optional(env, key, schema, problem);
  if (value === null) throw new TelegramEnvError(key, "is required");
  return value;
}

/** The contracts are not audited and the bot speaks about test chips only, so it runs for the testnet alone. */
function testnet(env: Env): TelcoinNetwork {
  const key = "TELCOIN_NETWORK";
  if (!env[key]?.trim()) throw new TelegramEnvError(key, "is required");
  let network: TelcoinNetwork;
  try {
    network = loadTelcoinNetwork(env);
  } catch {
    throw new TelegramEnvError(key, "does not give a usable network; use adiri");
  }
  if (network.chainId !== Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID)) throw new TelegramEnvError(key, "the bot runs for the Adiri testnet only");
  return network;
}

export function parseTelegramEnv(env: Env): TelegramEnv {
  const bare = "must be a bare http(s) origin";
  const id = "must be a chat id, a whole number";
  return {
    token: required(env, "TELEGRAM_BOT_TOKEN", token, "must have no spaces"),
    apiOrigin: new URL(required(env, "TELEGRAM_API_ORIGIN", origin, bare)).origin,
    webOrigin: new URL(required(env, "TELEGRAM_WEB_ORIGIN", origin, bare)).origin,
    groupId: optional(env, "TELEGRAM_GROUP_ID", chatId, id),
    adminChatId: optional(env, "TELEGRAM_ADMIN_CHAT_ID", chatId, id),
    allowedHosts: optional(env, "TELEGRAM_ALLOWED_HOSTS", hosts, "must be a comma list of host names") ?? [],
    tableAlerts: optional(env, "TELEGRAM_TABLE_ALERTS", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    potAlerts: optional(env, "TELEGRAM_POT_ALERTS", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    weeklyLeaderboard: optional(env, "TELEGRAM_WEEKLY_LEADERBOARD", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    dailyRecap: optional(env, "TELEGRAM_DAILY_RECAP", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    events: optional(env, "TELEGRAM_EVENTS", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    liveUpdates: optional(env, "TELEGRAM_LIVE_UPDATES", z.enum(["on", "off"]), 'must be "on" or "off"') !== "off",
    casKey: optional(env, "TELEGRAM_CAS_KEY", token, "must have no spaces"),
    casAllowed: optional(env, "TELEGRAM_CAS_ALLOWED", ids, "must be a comma list of user ids") ?? [],
    network: testnet(env),
  };
}
