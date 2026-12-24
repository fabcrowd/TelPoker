// The help commands, the topic buttons and typed questions.
import { ADIRI_FAUCET_URL, validateUsername } from "@telcoinpoker/shared";
import { InlineKeyboard, type CommandContext, type Composer, type Context } from "grammy";
import type { Logger } from "../bot/log";
import { ANSWERS, TOPICS, type Answer } from "./answers";
import type { SiteApi } from "./api";
import type { TelegramEnv } from "./env";
import { describeError } from "./errors";
import { escapeHtml } from "./html";
import type { AnswerLimit } from "./limits";
import { matchQuestion } from "./match";
import { chipsText, networkText, playerText, shownTables, statusText, tablesText, topText } from "./render";
import { SITE_PATHS } from "./sitePaths";
import { API_DOWN_TEXT, NO_MATCH_TEXT, RULES_TEXT, SCAM_TEXT, SITE_TEXT, START_TEXT, TOPICS_TEXT, withValueNote } from "./texts";

const DEEP_LINK = "faq_";
/** Commands that wait for the site's API at the same time. */
const MAX_IN_FLIGHT = 8;
const BUSY_TEXT = "The bot is busy. Try again in a moment.";

export interface HelpDeps {
  env: TelegramEnv;
  api: SiteApi;
  limit: AnswerLimit;
  /** Takes over work that the update loop must not wait for. */
  detach: (work: Promise<void>) => void;
  log: Logger;
}

interface Message {
  text: string;
  keyboard?: InlineKeyboard;
}

export function registerHelp(bot: Composer<Context>, { env, api, limit, detach, log }: HelpDeps): void {
  const site = (path: string): string => `${env.webOrigin}${path}`;

  const options = (keyboard?: InlineKeyboard) => ({
    parse_mode: "HTML" as const,
    link_preview_options: { is_disabled: true },
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
  const noted = ({ text, keyboard }: Message): string => withValueNote(text, keyboard?.inline_keyboard.flat().map((b) => b.text));
  const reply = (ctx: Context, message: Message) => ctx.reply(noted(message), options(message.keyboard));
  const edit = (ctx: Context, message: Message) => ctx.editMessageText(noted(message), options(message.keyboard));

  const topics = (text: string): Message => {
    const keyboard = new InlineKeyboard();
    for (const topic of TOPICS) keyboard.text(topic.title, `t:${topic.id}`).row();
    return { text, keyboard };
  };
  const questions = (answers: readonly Answer[], text: string): Message => {
    const keyboard = new InlineKeyboard();
    for (const a of answers) keyboard.text(a.question, `a:${a.id}`).row();
    return { text, keyboard };
  };
  const answer = (a: Answer): Message => ({
    text: `<b>${escapeHtml(a.question)}</b>\n${escapeHtml(a.text)}`,
    keyboard: new InlineKeyboard().url("Read more", site(a.path)).row().text("All topics", "m"),
  });

  const admit = (ctx: Context): boolean => ctx.chat !== undefined && limit.admit(ctx.chat, ctx.from?.id ?? 0);
  /** A command, answered only as often as the limits allow. */
  const command = (name: string | string[], handler: (ctx: CommandContext<Context>) => unknown): void => {
    bot.command(name, async (ctx) => {
      if (admit(ctx)) await handler(ctx);
    });
  };

  let inFlight = 0;
  const answerLive = async (ctx: Context, build: () => Promise<Message>): Promise<void> => {
    let message: Message;
    try {
      message = await build();
    } catch (error) {
      log.warn(describeError(error), "the site API did not answer");
      message = { text: API_DOWN_TEXT };
    }
    await reply(ctx, message);
  };
  /** A command that reads the API runs on its own, so that a slow site never holds up moderation. */
  const live = async (ctx: Context, build: () => Promise<Message>): Promise<void> => {
    if (inFlight >= MAX_IN_FLIGHT) {
      await reply(ctx, { text: BUSY_TEXT });
      return;
    }
    inFlight++;
    detach(
      answerLive(ctx, build)
        .catch((error: unknown) => log.error(describeError(error), "a command could not be answered"))
        .finally(() => void inFlight--),
    );
  };

  command(["start", "help"], (ctx) => {
    const wanted = ctx.match.startsWith(DEEP_LINK) ? ANSWERS.find((a) => a.id === ctx.match.slice(DEEP_LINK.length)) : undefined;
    return reply(ctx, wanted ? answer(wanted) : topics(START_TEXT));
  });
  command("faq", (ctx) => reply(ctx, topics(TOPICS_TEXT)));
  command("rules", (ctx) => reply(ctx, { text: RULES_TEXT }));
  command("scam", (ctx) => reply(ctx, { text: SCAM_TEXT }));
  command("network", (ctx) => reply(ctx, { text: networkText(env.network), keyboard: new InlineKeyboard().url("Open the site", site(SITE_PATHS.home)) }));
  command("site", (ctx) => {
    const keyboard = new InlineKeyboard()
      .url("Lobby", site(SITE_PATHS.home))
      .url("Sign in", site(SITE_PATHS.login))
      .row()
      .url("Leaderboard", site(SITE_PATHS.leaderboard))
      .row()
      .url("About", site(SITE_PATHS.about))
      .url("Terms", site(SITE_PATHS.terms));
    return reply(ctx, { text: SITE_TEXT, keyboard });
  });

  command("tables", (ctx) =>
    live(ctx, async () => {
      const tables = await api.tables();
      const keyboard = new InlineKeyboard();
      for (const t of shownTables(tables)) keyboard.url(`Open ${t.name.slice(0, 40)}`, site(SITE_PATHS.table(t.id))).row();
      return { text: tablesText(tables), keyboard };
    }),
  );
  command("status", (ctx) => live(ctx, async () => ({ text: statusText(await api.ready()) })));
  command("chips", (ctx) =>
    live(ctx, async () => ({
      text: chipsText(await api.faucet()),
      keyboard: new InlineKeyboard().url("Open the site", site(SITE_PATHS.home)).row().url("Public Adiri faucet", ADIRI_FAUCET_URL),
    })),
  );
  command("top", (ctx) =>
    live(ctx, async () => ({ text: topText(await api.leaderboard()), keyboard: new InlineKeyboard().url("Leaderboard", site(SITE_PATHS.leaderboard)) })),
  );
  command("player", (ctx) => {
    const typed = ctx.match.trim();
    if (typed === "") return reply(ctx, { text: "Write the name after the command, for example /player name" });
    const name = validateUsername(typed);
    if (!name.ok) return reply(ctx, { text: "No player by that name." });
    return live(ctx, async () => {
      const found = await api.player(name.username);
      if (found === null) return { text: "No player by that name." };
      return { text: playerText(found), keyboard: new InlineKeyboard().url("Profile", site(SITE_PATHS.player(found.player.username))) };
    });
  });

  bot.callbackQuery(/^(m|t:.+|a:.+)$/, async (ctx) => {
    // A tap costs an edit, so it counts like a command; over the limit it is only answered.
    if (!admit(ctx)) {
      await ctx.answerCallbackQuery({ text: "Wait a few seconds, then tap again." });
      return;
    }
    await ctx.answerCallbackQuery();
    const [kind, id] = ctx.callbackQuery.data.split(":");
    if (kind === "a") {
      const wanted = ANSWERS.find((a) => a.id === id);
      if (wanted) await edit(ctx, answer(wanted));
      return;
    }
    const topic = TOPICS.find((t) => t.id === id);
    if (topic === undefined) {
      await edit(ctx, topics(TOPICS_TEXT));
      return;
    }
    const list = questions(ANSWERS.filter((a) => a.topic === topic.id), `<b>${escapeHtml(topic.title)}</b>`);
    list.keyboard?.text("All topics", "m");
    await edit(ctx, list);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    // In a group only commands (above) and replies to the bot are answered.
    if (ctx.chat.type !== "private" && (ctx.message.reply_to_message?.from?.id !== ctx.me.id || text.startsWith("/"))) return;
    if (!admit(ctx)) return;
    const found = matchQuestion(text, ANSWERS);
    if (found.kind === "one") await reply(ctx, answer(found.answer));
    else if (found.kind === "several") await reply(ctx, questions(found.answers, "Which of these do you mean?"));
    else await reply(ctx, topics(NO_MATCH_TEXT));
  });
}
