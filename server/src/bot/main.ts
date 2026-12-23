// The house-bot process: one bot per key in HOUSE_BOT_KEYS. SIGINT or SIGTERM makes each leave its table, then exits.
import { createHouseBot } from "./bot";
import { parseBotEnv, type BotEnv } from "./env";
import { createLogger, reason } from "./log";

const log = createLogger();

function load(): BotEnv {
  try {
    return parseBotEnv(process.env);
  } catch (error) {
    log.error({ reason: reason(error) }, "the house bots cannot start");
    process.exit(1);
  }
}

const env = load();
const botNames = new Set<string>();
const bots = env.bots.map((spec, index) => createHouseBot({ env, spec, index, botNames, log, options: { idleLeaveMs: env.idleLeaveMs } }));

let stopping = false;
const stop = async (): Promise<void> => {
  if (stopping) return;
  stopping = true;
  await Promise.all(bots.map((bot) => bot.stop()));
  process.stdout.write("house bots stopped\n", () => process.exit(0));
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

for (const bot of bots) bot.start();
