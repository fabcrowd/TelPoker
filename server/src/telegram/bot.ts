// Puts the handlers together, in the order they must run: which chat, join check, hygiene, report, help.
import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import { Bot, type BotConfig, type BotError, type Context } from "grammy";
import type { Logger } from "../bot/log";
import { createDirectory } from "./admins";
import { startTableAlerts } from "./alerts";
import { createSiteApi } from "./api";
import { createChallenge } from "./challenge";
import { systemClock, type Clock } from "./clock";
import type { TelegramEnv } from "./env";
import { describeError } from "./errors";
import { registerHelp } from "./help";
import { registerHygiene } from "./hygiene";
import { registerJoin } from "./join";
import { createAnswerLimit } from "./limits";
import { createNotify } from "./notices";
import { registerReport } from "./report";
import { registerRooms } from "./rooms";
import { registerWelcome } from "./welcome";

export interface BotDeps {
  env: TelegramEnv;
  log: Logger;
  fetch?: typeof fetch;
  clock?: Clock;
  /** Given by tests; otherwise read from Telegram at start. */
  botInfo?: BotConfig<Context>["botInfo"];
  /** Takes over work the update loop does not wait for. Each such task handles its own errors. */
  detach?: (work: Promise<void>) => void;
  /** Given: the table alerts run until it aborts. */
  signal?: AbortSignal;
}

/** The hosts whose links may stay: the site, the explorer, the faucet and the listed extras. */
function linkHosts(env: TelegramEnv): Set<string> {
  const urls = [env.webOrigin, ADIRI_FAUCET_URL, ...(env.network.blockExplorerUrls ?? [])];
  return new Set([...urls.map((url) => new URL(url).hostname), ...env.allowedHosts]);
}

export function createTelegramBot({ env, log, fetch: fetcher = fetch, clock = systemClock, botInfo, detach = (work) => void work, signal }: BotDeps): Bot {
  const bot = new Bot(env.token, botInfo ? { botInfo } : {});
  const onError = (error: BotError): void => log.error({ ...describeError(error.error), updateId: error.ctx.update.update_id }, "an update could not be handled");
  bot.catch(onError);
  // The boundary makes a failing handler end the same way however the update arrives.
  const safe = bot.errorBoundary(onError);
  const { groupId, adminChatId } = env;

  const limit = createAnswerLimit(clock);
  const notify = createNotify(bot.api, clock, log);
  registerRooms(safe, { groupId, adminChatId, log });
  if (groupId !== null) {
    const directory = createDirectory(bot.api, clock, log);
    registerWelcome(safe, { groupId, webOrigin: env.webOrigin, api: bot.api, limit, clock, detach, log });
    registerJoin(safe, { groupId, adminChatId, api: bot.api, challenge: createChallenge(env.token), directory, clock, log });
    registerHygiene(safe, { groupId, hosts: linkHosts(env), directory, notify, limit, clock, log });
    if (adminChatId !== null) registerReport(safe, { groupId, adminChatId, notify, limit, log });
  }
  const site = createSiteApi(env.apiOrigin, fetcher, clock);
  registerHelp(safe, { env, api: site, limit, notify, detach, log });
  if (signal && groupId !== null && env.tableAlerts) {
    const stop = startTableAlerts({ api: bot.api, site, groupId, webOrigin: env.webOrigin, clock, log });
    signal.addEventListener("abort", stop, { once: true });
  }
  return bot;
}
