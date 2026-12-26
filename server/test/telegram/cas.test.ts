// Known spammers (CAS): what is sent, who is banned, and that no failure lets a person past the join check.
import { describe, expect, it } from "vitest";
import { parseTelegramEnv } from "../../src/telegram/env";
import { ADMIN, ADMIN_CHAT, GROUP, groupChat, harness, inGroup, MEMBER, tap, type Options } from "./harness";

const KEY = "cas-secret-key-123";
const EVE = { id: 666, is_bot: false, first_name: "Eve" } as const;
const listedBody = { ok: true, result: { anything: 1 } };
const clean = { ok: false, description: "Record not found." };

interface Seen {
  url: string;
  authorization: string | null;
}

function cas(answer: (id: number) => Response | Promise<Response> = (id) => Response.json(id === EVE.id ? listedBody : clean), options: Options = {}) {
  const seen: Seen[] = [];
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push({ url: url.href, authorization: new Headers(init?.headers).get("Authorization") });
    return answer(Number(url.searchParams.get("user_id")));
  }) as typeof fetch;
  const h = harness({ ...options, fetch: fetcher, env: { casKey: KEY, ...options.env } });
  return { h, seen };
}
type H = ReturnType<typeof harness>;

const request = (user: object) => ({ chat_join_request: { chat: groupChat(), from: user, user_chat_id: (user as { id: number }).id, date: 0 } });
const joined = (user: object, from: object = user) => ({
  chat_member: { chat: groupChat(), from, date: 0, via_join_request: true, old_chat_member: { status: "left", user }, new_chat_member: { status: "member", user } },
});
const questions = (h: H) => h.sent().filter((p) => p.chat_id > 0);
const welcomes = (h: H) => h.sent().filter((p) => p.chat_id === GROUP && String(p.text).startsWith("Welcome, "));
const toAdmins = (h: H) => h.sent().filter((p) => p.chat_id === ADMIN_CHAT).map((p) => p.text as string);

describe("without a key", () => {
  it("checks and sends nothing", async () => {
    const { h, seen } = cas(undefined, { env: { casKey: null } });
    await h.send(request(EVE));
    await h.send(joined(EVE));
    await h.send(inGroup("hi", {}, { from: EVE }));
    expect(seen).toEqual([]);
    expect(questions(h)).toHaveLength(1);
  });
});

describe("a join request", () => {
  it("of a listed person is declined and banned, with a line that says how to undo it, and no question", async () => {
    const { h, seen } = cas();
    await h.send(request(EVE));
    expect(seen).toEqual([{ url: `https://api.cas.chat/check?user_id=${EVE.id}`, authorization: `Bearer ${KEY}` }]);
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: EVE.id }]);
    expect(h.of("banChatMember")).toEqual([expect.objectContaining({ chat_id: GROUP, user_id: EVE.id })]);
    expect(questions(h)).toEqual([]);
    expect(toAdmins(h)).toHaveLength(1);
    expect(toAdmins(h)[0]).toContain(`/unban ${EVE.id}`);
  });

  it("of another person gets the question", async () => {
    const { h } = cas();
    await h.send(request(MEMBER));
    expect(questions(h)).toHaveLength(1);
    expect(h.of("banChatMember")).toEqual([]);
  });

  it.each([
    ["a bad key", () => Response.json({ ok: false, error_code: 401 }, { status: 401 })],
    ["a server error", () => new Response("no", { status: 500 })],
    ["junk", () => Response.json({ yes: true })],
    ["a network error", () => Promise.reject(new Error(`failed with ${KEY}`))],
    ["ok without a result", () => Response.json({ ok: true })],
  ])("gets the question after %s, and the key is never logged", async (_what, answer) => {
    const { h } = cas(answer as never);
    await h.send(request(EVE));
    expect(questions(h)).toHaveLength(1);
    expect(h.of("banChatMember")).toEqual([]);
    expect(h.lines.join("") + JSON.stringify(h.calls)).not.toContain(KEY);
  });

  it("warns once per outage, and tells the admins once that the key is refused", async () => {
    const { h } = cas(() => Response.json({ ok: false }, { status: 401 }));
    await h.send(request(EVE));
    await h.send(request(MEMBER));
    expect(h.lines).toHaveLength(1);
    expect(toAdmins(h)).toHaveLength(1);
    expect(toAdmins(h)[0]).toMatch(/key/);
  });

  it("does not wait in the update loop, and is asked after 3 seconds without an answer", async () => {
    const abortable = (async (_input: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as never as typeof fetch;
    const h = harness({ fetch: abortable, env: { casKey: KEY } });
    await h.push(request(EVE));
    expect(questions(h)).toEqual([]);
    await h.clock.advance(3_000);
    await h.settle();
    expect(questions(h)).toHaveLength(1);
  });

  it("asks once when the request is repeated while it is checked", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { h, seen } = cas(async () => (await gate, Response.json(clean)));
    await h.push(request(MEMBER));
    await h.push(request(MEMBER));
    release();
    await h.settle();
    expect(seen).toHaveLength(1);
    expect(questions(h)).toHaveLength(1);
  });

  it("asks nothing of a person an admin let in while they were checked", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { h } = cas(async () => (await gate, Response.json(clean)));
    await h.push(request(MEMBER));
    await h.push(joined(MEMBER, ADMIN));
    release();
    await h.settle();
    expect(questions(h)).toEqual([]);
  });

  it("counts as not listed over 30 checks a minute", async () => {
    const { h, seen } = cas(() => Response.json(listedBody), { env: { adminChatId: null } });
    // Thirty by first messages: that many requests in a minute would be a raid.
    for (let id = 3000; id < 3030; id++) await h.send(inGroup("hi", {}, { from: { id, is_bot: false, first_name: "a" } }));
    await h.send(request({ id: 3030, is_bot: false, first_name: "a" }));
    expect(seen).toHaveLength(30);
    expect(questions(h).map((p) => p.chat_id)).toContain(3030);
  });
});

describe("a member", () => {
  it("who is listed is banned with their messages and gets no welcome", async () => {
    const { h } = cas();
    await h.send(joined(EVE, ADMIN));
    expect(h.of("banChatMember")).toEqual([{ chat_id: GROUP, user_id: EVE.id, revoke_messages: true }]);
    expect(welcomes(h)).toEqual([]);
    expect(toAdmins(h)[0]).toContain(`/unban ${EVE.id}`);
  });

  it("is checked once in 24 hours", async () => {
    const { h, seen } = cas();
    await h.send(request(MEMBER));
    await h.send(joined(MEMBER));
    await h.send(inGroup("hi"));
    expect(seen).toHaveLength(1);
    expect(welcomes(h)).toHaveLength(1);
  });

  it("is checked at their first message, once, and banned if listed", async () => {
    const { h, seen } = cas();
    await h.send(inGroup("hi", {}, { from: EVE }));
    await h.send(inGroup("hi", {}, { from: EVE }));
    expect(seen).toHaveLength(1);
    expect(h.of("banChatMember")).toEqual([{ chat_id: GROUP, user_id: EVE.id, revoke_messages: true }]);
  });

  it("does not hold the rules up while being checked", async () => {
    const { h } = cas(() => new Promise<Response>(() => {}));
    await h.push(inGroup("evil.example", { entities: [{ type: "url", offset: 0, length: 12 }] }, { from: EVE }));
    expect(h.of("deleteMessage")).toHaveLength(1);
  });

  it("who is an admin or a bot is never banned", async () => {
    const { h, seen } = cas(() => Response.json(listedBody), {
      answer: (method) => (method === "getChatMember" ? { ok: true, result: { status: "administrator", user: EVE } } : undefined),
    });
    await h.send(inGroup("hi", {}, { from: ADMIN }));
    expect(seen).toEqual([]);
    await h.send(joined(EVE));
    await h.send(joined({ id: 77, is_bot: true, first_name: "b" }));
    expect(h.of("banChatMember")).toEqual([]);
  });

  it("who was unbanned by an admin, or is on the allowed list, is left alone", async () => {
    const { h, seen } = cas(undefined, {
      env: { casAllowed: [MEMBER.id] },
      answer: (method, payload) =>
        method === "getChatMember" ? { ok: true, result: { status: payload.user_id === ADMIN.id ? "creator" : "kicked", user: payload.user_id === ADMIN.id ? ADMIN : EVE } } : undefined,
    });
    await h.send(inGroup(`/unban ${EVE.id}`, {}, { from: ADMIN }));
    await h.send(request(EVE));
    await h.send(request(MEMBER));
    expect(seen).toEqual([]);
    expect(h.of("banChatMember")).toEqual([]);
    expect(questions(h)).toHaveLength(2);
  });

  it("who cannot be banned is named to the admins as such", async () => {
    const { h } = cas(undefined, { answer: (method) => (method === "banChatMember" ? { ok: false, error_code: 400, description: "x" } : undefined) });
    await h.send(joined(EVE));
    expect(toAdmins(h)[0]).toMatch(/could not be banned/);
  });
});

describe("a ban while a request is open", () => {
  const unlisted = () => Response.json(clean);

  it("by an admin, during the CAS check: no question, and the request is declined", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { h } = cas(async () => (await gate, unlisted()));
    await h.push(request(MEMBER));
    await h.push(inGroup(`/ban ${MEMBER.id}`, {}, { from: ADMIN }));
    release();
    await h.settle();
    expect(questions(h)).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id }]);
  });

  it("by an admin, while the question is on its way: it is closed and takes no tap", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { h } = cas(unlisted, { during: async (method) => void (method === "sendMessage" && (await gate)), env: { adminChatId: null } });
    await h.push(request(MEMBER));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const data = questions(h)[0]!.reply_markup.inline_keyboard.flat() as { callback_data: string }[];
    const banning = h.push(inGroup(`/ban ${MEMBER.id}`, {}, { from: ADMIN }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await banning;
    await h.settle();
    for (const b of data) await h.send(tap(b.callback_data));
    expect(h.of("approveChatJoinRequest")).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toHaveLength(1);
    expect(h.of("editMessageText")).toHaveLength(1);
  });

  it("by CAS after a restart, which has forgotten the question", async () => {
    const { h } = cas();
    await h.send(inGroup("hi", {}, { from: EVE }));
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: EVE.id }]);
  });

  it("by CAS, when a later check finds the person listed", async () => {
    let answers = 0;
    const { h } = cas(() => (++answers === 1 ? new Response("no", { status: 500 }) : Response.json(listedBody)));
    await h.send(request(EVE));
    const data = questions(h)[0]!.reply_markup.inline_keyboard.flat() as { callback_data: string }[];
    await h.send(inGroup("hi", {}, { from: EVE }));
    for (const b of data) await h.send(tap(b.callback_data, EVE));
    expect(h.of("banChatMember")).toHaveLength(1);
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: EVE.id }]);
    expect(h.of("approveChatJoinRequest")).toEqual([]);
  });
});

describe("a first message without an answer", () => {
  const say = (h: H) => h.send(inGroup("hi", {}, { from: EVE }));
  const TEN = 10 * 60_000;

  it("is checked again after an outage, not more often than every 10 minutes", async () => {
    let answers = 0;
    const { h, seen } = cas(() => (++answers === 1 ? new Response("no", { status: 500 }) : Response.json(listedBody)));
    await say(h);
    await h.clock.advance(TEN - 1);
    await say(h);
    expect(seen).toHaveLength(1);
    await h.clock.advance(1);
    await say(h);
    expect(seen).toHaveLength(2);
    expect(h.of("banChatMember")).toHaveLength(1);
  });

  it("is checked again after the minute's cap", async () => {
    const { h, seen } = cas();
    for (let id = 3000; id < 3030; id++) await h.send(inGroup("hi", {}, { from: { id, is_bot: false, first_name: "a" } }));
    await say(h);
    await h.clock.advance(TEN);
    await say(h);
    expect(seen).toHaveLength(31);
    expect(h.of("banChatMember")).toHaveLength(1);
  });

  it("is checked again when the admins could not be read", async () => {
    let fail = true;
    const { h, seen } = cas(undefined, { answer: (method) => (method === "getChatAdministrators" && fail ? { ok: false, error_code: 429, description: "x" } : undefined) });
    await say(h);
    expect(seen).toEqual([]);
    fail = false;
    await h.clock.advance(TEN);
    await say(h);
    expect(h.of("banChatMember")).toHaveLength(1);
  });
});

describe("settings", () => {
  const GOOD = { TELEGRAM_BOT_TOKEN: "123:abc", TELEGRAM_API_ORIGIN: "https://api.example", TELEGRAM_WEB_ORIGIN: "https://site.example", TELCOIN_NETWORK: "adiri" };

  it("has CAS off unless a key is given", () => {
    expect(parseTelegramEnv(GOOD)).toMatchObject({ casKey: null, casAllowed: [] });
    expect(parseTelegramEnv({ ...GOOD, TELEGRAM_CAS_KEY: " k1 ", TELEGRAM_CAS_ALLOWED: "5, 6," })).toMatchObject({ casKey: "k1", casAllowed: [5, 6] });
  });

  it.each([
    ["TELEGRAM_CAS_KEY", "two words"],
    ["TELEGRAM_CAS_ALLOWED", "5,secret-value"],
  ])("names %s and never its value", (key, value) => {
    expect(() => parseTelegramEnv({ ...GOOD, [key]: value })).toThrow(key);
    expect(() => parseTelegramEnv({ ...GOOD, [key]: value })).not.toThrow(value);
  });
});
