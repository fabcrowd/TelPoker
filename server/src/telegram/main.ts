// The Telegram help and moderation bot, by long polling: no port is opened. SIGINT or SIGTERM stops it. Keep grammY's
// DEBUG output off where it runs: it can print request URLs, which hold the token.
import { createLogger } from "../bot/log";
import { createTelegramBot } from "./bot";
import { parseTelegramEnv, TelegramEnvError, type TelegramEnv } from "./env";
import { describeError } from "./errors";
import { ALLOWED_UPDATES, configureBot } from "./startup";

const STOP_LIMIT_MS = 8_000;

const log = createLogger();

function load(): TelegramEnv {
  try {
    return parseTelegramEnv(process.env);
  } catch (error) {
    // Only this class's message is known to hold no value.
    log.error(error instanceof TelegramEnvError ? { reason: error.message } : describeError(error), "the Telegram bot cannot start");
    process.exit(1);
  }
}

// Node's own report of an uncaught error would print the request URL.
process.on("uncaughtException", (error) => {
  log.error(describeError(error), "the Telegram bot stopped on an error");
  process.exit(1);
});

const env = load();
const shutdown = new AbortController();
/** What the abort leaves to be finished, such as deleting the live update. */
const closing: Promise<void>[] = [];
const bot = createTelegramBot({ env, log, signal: shutdown.signal, atStop: (work) => void closing.push(work) });
await configureBot(bot.api, env, log);

const running = bot
  .start({ allowed_updates: [...ALLOWED_UPDATES], onStart: (me) => log.info({ username: me.username }, "the Telegram bot is running") })
  .catch((error: unknown) => {
    log.error(describeError(error), "the Telegram bot stopped on an error");
    process.exit(1);
  });

let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  shutdown.abort();
  // Waits for the update in hand; the limit covers a stop while Telegram cannot be reached.
  const limit = new Promise<void>((resolve) => setTimeout(resolve, STOP_LIMIT_MS).unref());
  await Promise.race([
    Promise.all([bot.stop().then(() => running).catch((error: unknown) => log.warn(describeError(error), "the stop was not clean")), ...closing]),
    limit,
  ]);
  process.stdout.write("telegram bot stopped\n", () => process.exit(0));
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
