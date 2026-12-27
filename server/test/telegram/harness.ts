// A real grammY bot with a fake token: outgoing calls are recorded and answered here, updates are handed to it by hand.
import { loadTelcoinNetwork } from "@telcoinpoker/shared";
import type { Transformer } from "grammy";
import { createTelegramBot } from "../../src/telegram/bot";
import type { Clock } from "../../src/telegram/clock";
import type { TelegramEnv } from "../../src/telegram/env";
import { createLogger } from "../../src/bot/log";

export const TOKEN = "123456:TEST-secret-token-abcdefghij";
export const GROUP = -1001234567890;
export const ADMIN_CHAT = -1009999999999;
export const OTHER_GROUP = -1005555555555;
export const WEB = "https://telcoinpoker.example";
export const API = "https://api.telcoinpoker.example";
export const BOT_USER = { id: 999, is_bot: true, first_name: "Helper", username: "tp_help_bot" } as const;
export const ADMIN = { id: 1, is_bot: false, first_name: "Ada" } as const;
export const MEMBER = { id: 500, is_bot: false, first_name: "Mia" } as const;

export interface Call {
  method: string;
  payload: Record<string, any>;
}

export interface Route {
  status?: number;
  body: unknown;
}

export class FakeClock implements Clock {
  time = 1_800_000_000_000;
  #timers: { at: number; fn: () => unknown }[] = [];
  now = (): number => this.time;
  setTimeout(fn: () => unknown, ms: number): () => void {
    const timer = { at: this.time + ms, fn };
    this.#timers.push(timer);
    return () => {
      this.#timers = this.#timers.filter((t) => t !== timer);
    };
  }
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const next = this.#timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      this.#timers = this.#timers.filter((t) => t !== next);
      this.time = next.at;
      await next.fn();
    }
    this.time = end;
  }
}

export interface Options {
  env?: Partial<TelegramEnv>;
  routes?: Record<string, Route | (() => Route)>;
  clock?: FakeClock;
  /** Answers one API method instead of the default. Return undefined to keep the default. */
  answer?: (method: string, payload: Record<string, any>) => { ok: boolean; result?: unknown; error_code?: number; description?: string; parameters?: { retry_after?: number } } | undefined;
  /** Runs while a call is on its way, to let other things happen meanwhile. */
  during?: (method: string) => Promise<void> | void;
  /** Replaces the fake fetch. */
  fetch?: typeof fetch;
  /** Given: the table alerts run until it aborts. */
  signal?: AbortSignal;
  /** Gets the work a stop has to wait for. */
  atStop?: (work: Promise<void>) => void;
}

export function env(overrides: Partial<TelegramEnv> = {}): TelegramEnv {
  return {
    token: TOKEN,
    apiOrigin: API,
    webOrigin: WEB,
    groupId: GROUP,
    adminChatId: ADMIN_CHAT,
    allowedHosts: [],
    tableAlerts: true,
    potAlerts: true,
    weeklyLeaderboard: true,
    // Off here: tests that move the clock over a night would get it too. daily.test.ts switches it on.
    dailyRecap: false,
    // Off here: most tests give no list of events. events.test.ts switches it on.
    events: false,
    // Off here: tests that keep two people at a table would get them too. live.test.ts switches it on.
    liveUpdates: false,
    casKey: null,
    casAllowed: [],
    network: loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" }),
    ...overrides,
  };
}

export function harness(options: Options = {}) {
  const calls: Call[] = [];
  const lines: string[] = [];
  const fetched: string[] = [];
  const clock = options.clock ?? new FakeClock();
  let messageId = 7000;
  const fakeFetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    fetched.push(url.pathname + url.search);
    const route = options.routes?.[url.pathname];
    if (route === undefined) throw new Error(`no route for ${url.pathname}`);
    const { status = 200, body } = typeof route === "function" ? route() : route;
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  const log = createLogger((line) => void lines.push(line));
  const work: Promise<void>[] = [];
  const bot = createTelegramBot({ env: env(options.env), log, fetch: options.fetch ?? fakeFetch, clock, botInfo: BOT_USER as never, detach: (task) => void work.push(task), signal: options.signal, atStop: options.atStop });
  const transformer: Transformer = async (_prev, method, payload) => {
    const sent = (payload ?? {}) as Record<string, any>;
    calls.push({ method, payload: sent });
    await options.during?.(method);
    const custom = options.answer?.(method, sent);
    if (custom !== undefined) return custom as never;
    let result: unknown = true;
    if (method === "sendMessage") result = { message_id: ++messageId, date: 0, chat: { id: sent.chat_id, type: "private" } };
    if (method === "getChatAdministrators") result = [{ status: "creator", user: ADMIN }];
    if (method === "getChat") result = { id: sent.chat_id, type: "supergroup" };
    if (method === "getChatMember") result = sent.user_id === ADMIN.id ? { status: "creator", user: ADMIN } : { status: "member", user: { id: sent.user_id, is_bot: false, first_name: MEMBER.first_name } };
    return { ok: true, result } as never;
  };
  bot.api.config.use(transformer);
  let updateId = 0;
  /** Hands the update over and returns when the update loop would take the next one. */
  const push = (update: object): Promise<void> => bot.handleUpdate({ update_id: ++updateId, ...update } as never);
  const settle = async (): Promise<void> => void (await Promise.all(work.splice(0)));
  const send = async (update: object): Promise<void> => {
    await push(update);
    await settle();
  };
  const of = (method: string): Record<string, any>[] => calls.filter((c) => c.method === method).map((c) => c.payload);
  const sent = (): Record<string, any>[] => of("sendMessage");
  const last = (): Record<string, any> => sent().at(-1) as Record<string, any>;
  return { bot, log, calls, lines, fetched, clock, send, push, settle, of, sent, last, methods: () => calls.map((c) => c.method) };
}

export type Harness = ReturnType<typeof harness>;

export const buttons = (payload: Record<string, any>): { text: string; url?: string; callback_data?: string }[] => (payload.reply_markup?.inline_keyboard ?? []).flat();

export const groupChat = (id = GROUP) => ({ id, type: "supergroup", title: "TelcoinPoker" }) as const;
export const privateChat = (user: { id: number; first_name: string }) => ({ id: user.id, type: "private", first_name: user.first_name }) as const;

let nextMessageId = 100;

/** A message update. A text that starts with "/" gets its command entity. */
export function message(text: string | null, extra: Record<string, unknown> = {}, options: { from?: object; chat?: object; edited?: boolean } = {}) {
  const from = (options.from ?? MEMBER) as { id: number; first_name: string };
  const command = text?.startsWith("/") ? [{ type: "bot_command", offset: 0, length: (text.split(" ")[0] as string).length }] : undefined;
  const body = {
    message_id: ++nextMessageId,
    date: 0,
    chat: options.chat ?? privateChat(from),
    from,
    ...(text === null ? {} : { text }),
    ...(command ? { entities: command } : {}),
    ...extra,
  };
  return options.edited ? { edited_message: { ...body, edit_date: 1 } } : { message: body };
}

export const inGroup = (text: string | null, extra: Record<string, unknown> = {}, options: { from?: object; edited?: boolean } = {}) => message(text, extra, { ...options, chat: groupChat() });

export function tap(data: string, from: object = MEMBER, chat: object = privateChat(MEMBER), messageId = 7001) {
  return { callback_query: { id: "cb", chat_instance: "x", from, data, message: { message_id: messageId, date: 1, chat, text: "question" } } };
}
