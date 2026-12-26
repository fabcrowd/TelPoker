// What must never leave the bot: the forbidden phrases, a value promise, the token and anybody's message text.
import { HttpError } from "grammy";
import { describe, expect, it } from "vitest";
import { ANSWERS, TOPICS } from "../../src/telegram/answers";
import { configureBot, ALLOWED_UPDATES } from "../../src/telegram/startup";
import { buttons, env, GROUP, groupChat, harness, inGroup, MEMBER, message, tap, TOKEN, type Harness } from "./harness";

const FORBIDDEN = /provably fair|trustless|gasless|instant finality|the house cannot see your cards/i;
/** The rule tested: a message that mentions chips or test TEL, in its text or buttons, says in the same message that they have no value. */
const MENTIONS = /chips|test TEL/i;

const ok = (data: unknown) => ({ body: { success: true, data } });
const ROUTES = {
  "/api/tables": ok([]),
  "/api/faucet": ok({ enabled: true, amountWei: "100000000000", available: true, claim: null }),
  "/api/leaderboard": ok([]),
  "/api/players/Mia_1": ok({ player: { username: "Mia_1", bot: false }, stats: { hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null } }),
  "/readyz": { body: { ok: true, database: true, tables: [] } },
};
const COMMANDS = ["/start", "/help", "/faq", "/tables", "/status", "/chips", "/network", "/top", "/player Mia_1", "/player", "/rules", "/scam", "/site", "/report", "zzz", "bots and session key"];

/** The table alerts in all their forms: one player, more players, a bot seat to take, and full. */
async function alerts() {
  const table = (bots: boolean[]) => ({
    id: 1, name: "Table 1", smallBlind: "1", bigBlind: "2", minBuyIn: "3", maxBuyIn: "4", maxSeats: 3,
    seats: bots.map((bot, seat) => ({ seat, bot })), status: "running", claims: [],
  });
  let seats: boolean[] = [];
  const stop = new AbortController();
  const h = harness({ routes: { "/api/tables": () => ok([table(seats)]) }, signal: stop.signal });
  await h.clock.advance(0);
  for (const next of [[false], [false, false], [false, true, true], [false, false, false]]) {
    seats = next;
    await h.clock.advance(20_000);
  }
  stop.abort();
  expect(h.calls.map((c) => c.method)).toEqual(["sendMessage", "editMessageText", "editMessageText", "editMessageText"]);
  return h.calls;
}

/** Every message and description the bot can send, with the button labels that go with it. */
async function everything(): Promise<string[]> {
  const h = harness({ routes: ROUTES });
  for (const command of COMMANDS) {
    await h.send(message(command));
    await h.clock.advance(3_100);
  }
  for (const data of [...TOPICS.map((t) => `t:${t.id}`), ...ANSWERS.map((a) => `a:${a.id}`)]) {
    await h.send(tap(data));
    await h.clock.advance(3_100);
  }
  await h.send(inGroup("evil.example", { entities: [{ type: "url", offset: 0, length: 12 }] }));
  for (let i = 0; i < 6; i++) await h.send(inGroup("hi"));
  await h.clock.advance(60_000);
  await h.send(inGroup("/rules"));
  await h.send(inGroup("/report"));
  await h.send(inGroup("/report",{ reply_to_message: { message_id: 4, date: 0, chat: groupChat(), from: MEMBER, text: "x" } }));
  await h.send({ chat_join_request: { chat: groupChat(), from: MEMBER, user_chat_id: MEMBER.id, date: 0 } });
  await h.clock.advance(300_000);
  await configureBot(h.bot.api, env());
  return [...h.calls, ...(await alerts())].flatMap(({ payload }) => {
    const texts = [payload.text, payload.description, payload.short_description].filter((t): t is string => typeof t === "string");
    const labels = buttons(payload).map((b) => b.text);
    const commands = ((payload.commands ?? []) as { description: string }[]).map((c) => c.description);
    return [...texts.map((t) => [t, ...labels].join("\n")), ...commands];
  });
}

describe("wording", () => {
  it("has no forbidden phrase, and no mention of chips or test TEL without saying they have no value", async () => {
    const texts = await everything();
    expect(texts.length).toBeGreaterThan(50);
    for (const text of texts) {
      expect(text).not.toMatch(FORBIDDEN);
      if (MENTIONS.test(text)) expect(text).toMatch(/no value/i);
    }
  });
});

describe("secrets and message text", () => {
  const SECRET_TEXT = "my very private words";
  const fails = (kind: "http" | "grammy" | "other") =>
    harness({
      answer: (method, payload) => {
        if (method !== "sendMessage" && method !== "deleteMessage") return undefined;
        if (kind === "grammy") return { ok: false, error_code: 400, description: "Bad Request: chat not found" };
        const url = `request to https://api.telegram.org/bot${TOKEN}/${method} failed, body ${JSON.stringify(payload)} ${SECRET_TEXT}`;
        if (kind === "http") throw new HttpError(`Network request for '${method}' failed!`, new Error(url));
        throw new Error(url);
      },
    });

  const clean = (h: Harness): void => {
    expect(h.lines.length).toBeGreaterThan(0);
    for (const line of h.lines) {
      expect(line).not.toContain(TOKEN);
      expect(line).not.toContain(SECRET_TEXT);
      expect(() => JSON.parse(line)).not.toThrow();
    }
  };

  it.each(["http", "grammy", "other"] as const)("logs neither after a %s error, in a handler or a timer", async (kind) => {
    const h = fails(kind);
    await h.send(message(`/rules ${SECRET_TEXT}`));
    await h.send(message(SECRET_TEXT));
    await h.send(inGroup(`${SECRET_TEXT} evil.example`, { entities: [{ type: "url", offset: 22, length: 12 }] }));
    await h.clock.advance(120_000);
    clean(h);
  });

  it("names the error without its message", async () => {
    const h = fails("grammy");
    await h.send(message("/rules"));
    expect(h.lines.join("")).toContain("Bad Request: chat not found");
    const other = fails("other");
    await other.send(message("/rules"));
    expect(other.lines.join("")).toContain('"error":"Error"');
  });

  it("logs neither when the API or a start-up call fails", async () => {
    const h = harness({
      routes: {
        "/api/tables": () => {
          throw new Error(`${TOKEN} ${SECRET_TEXT}`);
        },
      },
      answer: (method) => (method.startsWith("setMy") ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined),
    });
    await h.send(message("/tables"));
    await configureBot(h.bot.api, env(), h.log);
    clean(h);
  });
});

describe("start-up", () => {
  it("asks for exactly the update kinds it handles", () => {
    expect([...ALLOWED_UPDATES].sort()).toEqual(["callback_query", "chat_join_request", "chat_member", "edited_message", "message", "my_chat_member"]);
  });

  it("sets the command lists and both descriptions", async () => {
    const h = harness();
    await configureBot(h.bot.api, env());
    const [inPrivate, inGroups] = h.of("setMyCommands");
    expect(inPrivate!.scope).toEqual({ type: "all_private_chats" });
    expect(inGroups!.scope).toEqual({ type: "all_group_chats" });
    const names = (p: Record<string, any>) => p.commands.map((c: { command: string }) => c.command);
    expect(names(inPrivate!)).toEqual(["start", "help", "faq", "tables", "status", "chips", "network", "top", "player", "rules", "scam", "site"]);
    expect(names(inGroups!)).toContain("report");
    expect(h.of("setMyDescription")[0]!.description.length).toBeLessThanOrEqual(512);
    expect(h.of("setMyShortDescription")[0]!.short_description.length).toBeLessThanOrEqual(120);
  });

  it("does not register /report without the admin chat or the group", async () => {
    for (const overrides of [{ adminChatId: null }, { groupId: null }]) {
      const h = harness();
      await configureBot(h.bot.api, env(overrides));
      expect(JSON.stringify(h.of("setMyCommands"))).not.toContain("report");
    }
    expect(GROUP).toBeLessThan(0);
  });
});
