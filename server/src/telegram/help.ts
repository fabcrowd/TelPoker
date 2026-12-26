// The help commands, the topic buttons and typed questions. None of it is answered in the group: the answer goes to the
// person in a private chat.
import { ADIRI_FAUCET_URL, validateUsername } from "@telcoinpoker/shared";
import { GrammyError, InlineKeyboard, type Composer, type Context } from "grammy";
import type { Logger } from "../bot/log";
import { ANSWERS, TOPICS, type Answer } from "./answers";
import type { SiteApi } from "./api";
import { safeName } from "./challenge";
import type { TelegramEnv } from "./env";
import { attempt, describeError } from "./errors";
import { escapeHtml } from "./html";
import type { AnswerLimit } from "./limits";
import { matchQuestion } from "./match";
import type { Notify } from "./notices";
import { chipsText, networkText, playerText, shownTables, statusText, tablesText, topText } from "./render";
import { SITE_PATHS } from "./sitePaths";
import { API_DOWN_TEXT, CHECK_DMS_TEXT, MORE_TOPICS, NO_MATCH_TEXT, PLAY_NOW, PRACTICE_HAND, privateOnlyText, RULES_TEXT, SCAM_TEXT, sentText, SITE_TEXT, START_TEXT, TOPICS_TEXT, WAIT_SECOND_TEXT, WAIT_SECONDS_TEXT, welcomeText, withValueNote } from "./texts";

// What may follow t.me/<bot>?start=
const DEEP_LINK = "faq_";
const TOPIC_LINK = "topic_";
const MENU_LINK = "menu";
export const WELCOME_LINK = "welcome";
const COMMAND_LINK = "cmd_";
const PLAYER_LINK = "player_";
/** A button in the group that carries a start payload: Telegram does not say when a URL button is tapped, so it cannot be one. */
const PAGE_DATA = "p:";
/** Telegram's limit for a button's data. */
const MAX_DATA_BYTES = 64;
/** Telegram's rule for a start payload. */
const PAYLOAD = /^[A-Za-z0-9_-]{1,64}$/;
/** Commands that wait for the site's API at the same time. */
const MAX_IN_FLIGHT = 8;
const BUSY_TEXT = "The bot is busy. Try again in a moment.";

export interface HelpDeps {
  env: TelegramEnv;
  api: SiteApi;
  limit: AnswerLimit;
  notify: Notify;
  /** Takes over work that the update loop must not wait for. */
  detach: (work: Promise<void>) => void;
  log: Logger;
}

interface Message {
  text: string;
  keyboard?: InlineKeyboard;
}

type Send = (message: Message) => Promise<unknown>;
/** What a command does with the words after it. */
type Body = (send: Send, typed: string) => unknown;

/** A person as a message in the group addresses them, so that Telegram notifies them. HTML. */
export const mention = (user: { id: number; first_name: string; username?: string }): string =>
  user.username ? `@${escapeHtml(user.username)}` : `<a href="tg://user?id=${user.id}">${escapeHtml(safeName(user.first_name))}</a>`;

export function registerHelp(bot: Composer<Context>, { env, api, limit, notify, detach, log }: HelpDeps): void {
  const site = (path: string): string => `${env.webOrigin}${path}`;

  const options = (keyboard?: InlineKeyboard) => ({
    parse_mode: "HTML" as const,
    link_preview_options: { is_disabled: true },
    ...(keyboard ? { reply_markup: keyboard } : {}),
  });
  const noted = ({ text, keyboard }: Message): string => withValueNote(text, keyboard?.inline_keyboard.flat().map((b) => b.text));
  const reply = (ctx: Context, message: Message) => ctx.reply(noted(message), options(message.keyboard));
  const edit = async (ctx: Context, message: Message): Promise<void> => {
    try {
      await ctx.editMessageText(noted(message), options(message.keyboard));
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
      // The same button twice: the message already shows the page.
      if (error.description.includes("message is not modified")) return;
      // Too old or deleted to be edited: the page goes out as a new message.
      await reply(ctx, message);
    }
  };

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

  const topicList = (topic: (typeof TOPICS)[number]): Message => {
    const list = questions(ANSWERS.filter((a) => a.topic === topic.id), `<b>${escapeHtml(topic.title)}</b>`);
    list.keyboard?.text("All topics", "m");
    return list;
  };
  const welcome = (): Message => {
    const keyboard = new InlineKeyboard().url(PLAY_NOW, site(SITE_PATHS.home)).url(PRACTICE_HAND, site(SITE_PATHS.practice)).row();
    for (const topic of TOPICS) keyboard.text(topic.title, `t:${topic.id}`).row();
    return { text: welcomeText(env.webOrigin), keyboard };
  };
  /** The page a start payload names, or null. */
  const linked = (payload: string): Message | null => {
    if (payload === MENU_LINK) return topics(TOPICS_TEXT);
    if (payload === WELCOME_LINK) return welcome();
    if (payload.startsWith(DEEP_LINK)) {
      const wanted = ANSWERS.find((a) => a.id === payload.slice(DEEP_LINK.length));
      return wanted ? answer(wanted) : null;
    }
    if (payload.startsWith(TOPIC_LINK)) {
      const topic = TOPICS.find((t) => t.id === payload.slice(TOPIC_LINK.length));
      return topic ? topicList(topic) : null;
    }
    return null;
  };
  /** The start payload that gives in private what this command asked for. */
  const payloadFor = (name: string, typed: string): string => {
    if ((name === "start" || name === "help") && linked(typed)) return typed;
    if (name === "player") {
      const player = validateUsername(typed.trim());
      const payload = player.ok ? `${COMMAND_LINK}${PLAYER_LINK}${player.username}` : "";
      if (PAYLOAD.test(payload)) return payload;
    }
    return `${COMMAND_LINK}${name}`;
  };

  const admit = (ctx: Context): boolean => ctx.chat !== undefined && limit.admit(ctx.chat, ctx.from?.id ?? 0);
  /** An answer sent to a person alone counts against their private limit, wherever they asked. */
  const admitPrivately = (userId: number): boolean => limit.admit({ id: userId, type: "private" }, userId);
  const inGroup = (ctx: Context): boolean => env.groupId !== null && ctx.chat?.id === env.groupId;
  /** Not an anonymous admin, a channel or a bot, to whom nothing can be sent. */
  const isPerson = (ctx: Context): boolean => ctx.msg?.sender_chat === undefined && ctx.from?.is_bot === false;
  const botLink = (ctx: Context): string => `https://t.me/${ctx.me.username}`;

  const groupNotice = (chatId: number, text: string, payload: string): Promise<boolean> => {
    const data = `${PAGE_DATA}${payload}`;
    const keyboard = new InlineKeyboard().text(MORE_TOPICS, Buffer.byteLength(data) <= MAX_DATA_BYTES ? data : `${PAGE_DATA}${MENU_LINK}`).url(PLAY_NOW, site(SITE_PATHS.home));
    return notify(chatId, text, keyboard, "HTML");
  };
  /**
   * The way to the answer for somebody the bot cannot write to. Held back by the group's cap and by the sender's own notice
   * while it is on screen. Says whether such a notice is there.
   */
  const askToOpen = async (ctx: Context, payload: string): Promise<boolean> => {
    const chatId = ctx.chat?.id;
    if (chatId === undefined) return false;
    const sender = ctx.msg?.sender_chat?.id ?? ctx.from?.id ?? 0;
    return limit.askNotice(chatId, sender, () => groupNotice(chatId, privateOnlyText(ctx.from && isPerson(ctx) ? mention(ctx.from) : null), payload));
  };
  const sendTo = (ctx: Context, userId: number, message: Message): Promise<boolean> =>
    attempt(log, "a direct message could not be sent", () => ctx.api.sendMessage(userId, noted(message), options(message.keyboard)));
  const tellSent = async (ctx: Context): Promise<void> => {
    if (ctx.chat && ctx.from && admit(ctx)) await groupNotice(ctx.chat.id, sentText(mention(ctx.from)), MENU_LINK);
  };
  /**
   * The answer goes to the person alone; the group only hears that it did, or how to open the private chat. False: neither
   * reached them, so their command is left where it is.
   */
  const answerPrivately = async (ctx: Context, message: Message, payload: string): Promise<boolean> => {
    const person = ctx.from;
    if (person === undefined) return false;
    if (!(await sendTo(ctx, person.id, message))) return askToOpen(ctx, payload);
    await tellSent(ctx);
    return true;
  };

  const bodies = new Map<string, Body>();
  /** A command, answered only as often as the limits allow. In the group it is removed. */
  const command = (name: string, body: Body): void => {
    bodies.set(name, body);
    bot.command(name, async (ctx) => {
      if (!inGroup(ctx)) {
        if (admit(ctx)) await body((message) => reply(ctx, message), ctx.match);
        return;
      }
      const remove = () => attempt(log, "a command could not be deleted", () => ctx.deleteMessage());
      const payload = payloadFor(name, ctx.match);
      if (!isPerson(ctx)) {
        if (await askToOpen(ctx, payload)) await remove();
      } else if (ctx.from && admitPrivately(ctx.from.id)) {
        await body(async (message) => {
          if (await answerPrivately(ctx, message, payload)) await remove();
        }, ctx.match);
      } else {
        await remove();
      }
    });
  };

  let inFlight = 0;
  const answerLive = async (send: Send, build: () => Promise<Message>): Promise<void> => {
    let message: Message;
    try {
      message = await build();
    } catch (error) {
      log.warn(describeError(error), "the site API did not answer");
      message = { text: API_DOWN_TEXT };
    }
    await send(message);
  };
  /** A command that reads the API runs on its own, so that a slow site never holds up moderation. */
  const live = async (send: Send, build: () => Promise<Message>): Promise<void> => {
    if (inFlight >= MAX_IN_FLIGHT) {
      await send({ text: BUSY_TEXT });
      return;
    }
    inFlight++;
    detach(
      answerLive(send, build)
        .catch((error: unknown) => log.error(describeError(error), "a command could not be answered"))
        .finally(() => void inFlight--),
    );
  };

  const start: Body = (send, payload) => {
    const page = linked(payload);
    if (page) return send(page);
    if (payload.startsWith(COMMAND_LINK)) {
      const wanted = payload.slice(COMMAND_LINK.length);
      const player = wanted.startsWith(PLAYER_LINK);
      const body = bodies.get(player ? "player" : wanted);
      if (body) return body(send, player ? wanted.slice(PLAYER_LINK.length) : "");
    }
    return send(topics(START_TEXT));
  };
  // A bare /start is somebody's first word to the bot.
  command("start", (send, payload) => start(send, payload || WELCOME_LINK));
  command("help", start);
  command("faq", (send) => send(topics(TOPICS_TEXT)));
  command("rules", (send) => send({ text: RULES_TEXT }));
  command("scam", (send) => send({ text: SCAM_TEXT }));
  command("network", (send) => send({ text: networkText(env.network), keyboard: new InlineKeyboard().url("Open the site", site(SITE_PATHS.home)) }));
  command("site", (send) => {
    const keyboard = new InlineKeyboard()
      .url("Lobby", site(SITE_PATHS.home))
      .url("Sign in", site(SITE_PATHS.login))
      .row()
      .url("Leaderboard", site(SITE_PATHS.leaderboard))
      .row()
      .url("About", site(SITE_PATHS.about))
      .url("Terms", site(SITE_PATHS.terms));
    return send({ text: SITE_TEXT, keyboard });
  });

  command("tables", (send) =>
    live(send, async () => {
      const tables = await api.tables();
      const keyboard = new InlineKeyboard();
      for (const t of shownTables(tables)) keyboard.url(`Open ${t.name.slice(0, 40)}`, site(SITE_PATHS.table(t.id))).row();
      return { text: tablesText(tables), keyboard };
    }),
  );
  command("status", (send) => live(send, async () => ({ text: statusText(await api.ready()) })));
  command("chips", (send) =>
    live(send, async () => ({
      text: chipsText(await api.faucet()),
      keyboard: new InlineKeyboard().url("Open the site", site(SITE_PATHS.home)).row().url("Public Adiri faucet", ADIRI_FAUCET_URL),
    })),
  );
  command("top", (send) =>
    live(send, async () => ({ text: topText(await api.leaderboard()), keyboard: new InlineKeyboard().url("Leaderboard", site(SITE_PATHS.leaderboard)) })),
  );
  command("player", (send, words) => {
    const typed = words.trim();
    if (typed === "") return send({ text: "Write the name after the command, for example /player name" });
    const name = validateUsername(typed);
    if (!name.ok) return send({ text: "No player by that name." });
    return live(send, async () => {
      const found = await api.player(name.username);
      if (found === null) return { text: "No player by that name." };
      return { text: playerText(found), keyboard: new InlineKeyboard().url("Profile", site(SITE_PATHS.player(found.player.username))) };
    });
  });

  // Last of the button handlers, so it takes every tap: one from a button of an older version opens the menu.
  bot.on("callback_query", async (ctx) => {
    const [kind, id] = (ctx.callbackQuery.data ?? "").split(":");
    // A failed answer (the tap is too old, say after a restart) must not keep the page from showing.
    const acknowledge = (other?: { text?: string; url?: string }) => attempt(log, "a tap could not be answered", () => ctx.answerCallbackQuery(other));
    // Under a message in the group the page goes to the tapper alone. Each tap is answered once, whatever fails.
    if (inGroup(ctx)) {
      const named = kind === "a" ? `${DEEP_LINK}${id}` : kind === "t" ? `${TOPIC_LINK}${id}` : "";
      const payload = `${kind}:` === PAGE_DATA && PAYLOAD.test(id ?? "") ? (id as string) : linked(named) ? named : MENU_LINK;
      if (!admitPrivately(ctx.from.id)) {
        await acknowledge({ text: WAIT_SECOND_TEXT });
        return;
      }
      let answered = false;
      const once = async (other?: { text?: string; url?: string }): Promise<void> => {
        if (answered) return;
        answered = true;
        await acknowledge(other);
      };
      try {
        await start(async (message) => {
          if (!(await sendTo(ctx, ctx.from.id, message))) return once({ url: `${botLink(ctx)}?start=${payload}` });
          await once({ text: CHECK_DMS_TEXT });
          await tellSent(ctx);
        }, payload);
      } catch (error) {
        await once();
        throw error;
      }
      return;
    }
    // A tap costs an edit, so it counts like a command; over the limit it is only answered.
    if (!admit(ctx)) {
      // Outside a private chat the group's limit holds, and its wait is longer.
      await acknowledge({ text: ctx.chat?.type === "private" ? WAIT_SECOND_TEXT : WAIT_SECONDS_TEXT });
      return;
    }
    await acknowledge();
    const wanted = kind === "a" ? `${DEEP_LINK}${id}` : kind === "t" ? `${TOPIC_LINK}${id}` : MENU_LINK;
    await edit(ctx, linked(wanted) ?? topics(TOPICS_TEXT));
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    // In a group only commands (above) and replies to the bot are answered.
    if (ctx.chat.type !== "private" && (ctx.message.reply_to_message?.from?.id !== ctx.me.id || text.startsWith("/"))) return;
    const group = inGroup(ctx);
    if (!group && !admit(ctx)) return;
    const found = matchQuestion(text, ANSWERS);
    // In the group a reply that matches nothing is left alone.
    if (group && found.kind === "none") return;
    const message =
      found.kind === "one" ? answer(found.answer) : found.kind === "several" ? questions(found.answers, "Which of these do you mean?") : topics(NO_MATCH_TEXT);
    if (!group) {
      await reply(ctx, message);
      return;
    }
    const payload = found.kind === "one" ? `${DEEP_LINK}${found.answer.id}` : MENU_LINK;
    if (!isPerson(ctx)) await askToOpen(ctx, payload);
    else if (admitPrivately(ctx.from.id)) await answerPrivately(ctx, message, payload);
  });
}
