// The Telegram bot's posts against a running game server, on the tests' fake Telegram API (test/telegram/harness.ts): a fake
// token, and every outgoing call answered in this process, so nothing reaches Telegram. For the fork's practice runs
// (adiri/scripts/tournament-fork.ts, opening-fork.ts). Arguments: the API origin and the web origin. Each message, with its
// button and whether it went to the served group, is one line on stdout.
import { systemClock } from "../src/telegram/clock";
import { buttons, GROUP, harness } from "../test/telegram/harness";

const [apiOrigin, webOrigin] = process.argv.slice(2);
if (apiOrigin === undefined || webOrigin === undefined) throw new Error("usage: telegram-fake <api origin> <web origin>");

const stop = new AbortController();
const bot = harness({
  env: { apiOrigin, webOrigin, events: true, tableAlerts: false, potAlerts: false, weeklyLeaderboard: false },
  fetch,
  clock: systemClock as never,
  signal: stop.signal,
});

let printed = 0;
const print = (): void => {
  const sent = bot.sent();
  for (; printed < sent.length; printed += 1) process.stdout.write(`TELEGRAM ${JSON.stringify({ text: sent[printed]?.text, button: buttons(sent[printed]!)[0], group: sent[printed]?.chat_id === GROUP })}\n`);
};
const timer = setInterval(print, 500);
process.stdin.on("data", () => {
  stop.abort();
  clearInterval(timer);
  print();
  process.exit(0);
});
