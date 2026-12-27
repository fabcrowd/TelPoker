// Puts the handlers together, in the order they must run: which chat, join check, hygiene, admin commands, report, help.
import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import { Bot, type BotConfig, type BotError, type Context } from "grammy";
import type { Logger } from "../bot/log";
import { createAdminLog } from "./adminlog";
import { createDirectory } from "./admins";
import { startTableAlerts } from "./alerts";
import { createSiteApi, type ApiTable } from "./api";
import { createCas } from "./cas";
import { createCasGuard, registerFirstMessageCheck } from "./casguard";
import { createChallenge } from "./challenge";
import { systemClock, type Clock } from "./clock";
import { startDailyRecap } from "./daily";
import type { TelegramEnv } from "./env";
import { describeError } from "./errors";
import { createEventPosts } from "./events";
import { registerHelp } from "./help";
import { registerHygiene } from "./hygiene";
import { registerJoin, type Withdraw } from "./join";
import { createAnswerLimit, createPostRecord } from "./limits";
import { createLiveUpdates } from "./live";
import { createLookalikes } from "./lookalike";
import { registerModeration } from "./moderation";
import { createNotify } from "./notices";
import { createPotAlerts } from "./potAlerts";
import { createRaid } from "./raid";
import { registerReport } from "./report";
import { registerRooms } from "./rooms";
import { createScamGuard } from "./scamguard";
import { createWarnings } from "./warnings";
import { startWeeklyLeaderboard } from "./weekly";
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
  /** Gets, when `signal` aborts, the work to be waited for before the process ends. */
  atStop?: (work: Promise<void>) => void;
}

/** The hosts whose links may stay: the site, the explorer, the faucet and the listed extras. */
function linkHosts(env: TelegramEnv): Set<string> {
  const urls = [env.webOrigin, ADIRI_FAUCET_URL, ...(env.network.blockExplorerUrls ?? [])];
  return new Set([...urls.map((url) => new URL(url).hostname), ...env.allowedHosts]);
}

export function createTelegramBot({ env, log, fetch: fetcher = fetch, clock = systemClock, botInfo, detach = (work) => void work, signal, atStop = (work) => void work }: BotDeps): Bot {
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
    const adminLog = createAdminLog(bot.api, adminChatId, clock, log);
    const onRefused = (): Promise<void> => adminLog.say("CAS refused the key (TELEGRAM_CAS_KEY): nobody is checked against the list of spammers.");
    const cas = env.casKey === null ? null : createCas({ key: env.casKey, fetch: fetcher, clock, log, onRefused });
    // The join check gives this once it is registered, and it needs the guard itself.
    let withdraw: Withdraw = async () => {};
    const guard = createCasGuard({ groupId, api: bot.api, cas, allowed: env.casAllowed, adminLog, withdraw: (userId) => withdraw(userId), log });
    const warnings = createWarnings(bot.api, groupId, clock, log);
    const raid = createRaid(clock, adminLog);
    const lookalikes = createLookalikes(groupId, directory, adminLog);
    const onScam = createScamGuard({ groupId, adminChatId, api: bot.api, adminLog, directory, clock, log });
    registerWelcome(safe, { groupId, webOrigin: env.webOrigin, api: bot.api, limit, guard, clock, detach, log });
    withdraw = registerJoin(safe, { groupId, adminChatId, api: bot.api, challenge: createChallenge(env.token), directory, guard, raid, lookalikes, detach, clock, log });
    registerFirstMessageCheck(safe, { groupId, guard, directory, detach, clock, log });
    registerHygiene(safe, { groupId, hosts: linkHosts(env), directory, notify, limit, onScam, clock, log });
    registerModeration(safe, { groupId, adminLog, warnings, guard, raid, notify, limit, withdraw, clock, log });
    if (adminChatId !== null) registerReport(safe, { groupId, adminChatId, notify, limit, log });
  }
  const site = createSiteApi(env.apiOrigin, fetcher, clock);
  registerHelp(safe, { env, api: site, limit, notify, detach, log });
  if (signal && groupId !== null) {
    // One record of the last post about games, so that live updates keep their distance from all of them.
    const record = createPostRecord(clock);
    const post = { api: bot.api, site, groupId, webOrigin: env.webOrigin, clock, log, record };
    const stops: (() => void)[] = [];
    // One read of the tables serves the seat alerts, the pot alerts, the live updates and the posts of the scheduled events.
    if (env.tableAlerts || env.potAlerts || env.events || env.liveUpdates) {
      const pots = env.potAlerts ? createPotAlerts(post) : undefined;
      const live = env.liveUpdates ? createLiveUpdates(post) : undefined;
      // The live update comes last, so that it sees what else was just posted.
      const also = async (tables: ApiTable[]): Promise<void> => {
        await pots?.(tables);
        await live?.read(tables);
      };
      stops.push(startTableAlerts({ ...post, seats: env.tableAlerts, also, held: env.events ? createEventPosts(post) : undefined, unread: live?.unread }));
      if (live) stops.push(() => atStop(live.stop()));
    }
    if (env.weeklyLeaderboard) stops.push(startWeeklyLeaderboard(post));
    if (env.dailyRecap) stops.push(startDailyRecap(post));
    for (const stop of stops) signal.addEventListener("abort", stop, { once: true });
  }
  return bot;
}
