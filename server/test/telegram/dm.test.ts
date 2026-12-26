// A help command in the group is answered in a direct message; the group only gets a short notice that deletes itself.
import { describe, expect, it } from "vitest";
import { TOPICS } from "../../src/telegram/answers";
import { ADMIN_CHAT, BOT_USER, buttons, groupChat, harness, inGroup, MEMBER, message, privateChat, tap, type Options } from "./harness";

const BOT_LINK = `https://t.me/${BOT_USER.username}`;
const SENT = "Mia, I sent you the answer in a private chat.";
const CLOSED = "I answer in a private chat. Tap the button, then Start.";
const person = (id: number) => ({ id, is_bot: false, first_name: "p" });
const anonymous = { id: 1087968824, is_bot: true, first_name: "Group" };
const toBot = { reply_to_message: { message_id: 1, date: 0, chat: groupChat(), from: BOT_USER, text: "hi" } };
const ok = (data: unknown) => ({ body: { success: true, data } });
const ROUTES = {
  "/api/tables": ok([]),
  "/api/players/Mia_1": ok({ player: { username: "Mia_1", country: "US", memberSince: "2026-12-01T00:00:00.000Z", bot: false }, stats: { hands: 1, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null } }),
};

/** The person never started the bot. */
const closed: Options = {
  routes: ROUTES,
  answer: (method, payload) => (method === "sendMessage" && payload.chat_id > 0 ? { ok: false, error_code: 403, description: "Forbidden: bot can't initiate conversation with a user" } : undefined),
};

const toGroup = (h: ReturnType<typeof harness>) => h.sent().filter((p) => p.chat_id === groupChat().id);
const toPerson = (h: ReturnType<typeof harness>, id: number = MEMBER.id) => h.sent().filter((p) => p.chat_id === id);
const urls = (payload: Record<string, any>) => buttons(payload).map((b) => b.url);

describe("a help command in the group", () => {
  it.each(["/start", "/help", "/faq", "/rules", "/scam", "/network", "/site", "/tables", "/status", "/chips", "/top", "/player Mia_1"])(
    "%s is answered in private, as there, and the command is removed",
    async (command) => {
      const direct = harness({ routes: ROUTES });
      await direct.send(message(command));
      const h = harness({ routes: ROUTES });
      await h.send(inGroup(command));
      expect(toPerson(h)).toEqual([direct.last()]);
      expect(h.of("deleteMessage")).toEqual([{ chat_id: groupChat().id, message_id: expect.any(Number) }]);
      expect(toGroup(h).map((p) => p.text)).toEqual([SENT]);
    },
  );

  it("says in the group that the answer was sent, with a button, for 30 seconds", async () => {
    const h = harness();
    await h.send(inGroup("/rules"));
    const notice = toGroup(h)[0]!;
    expect(buttons(notice)).toEqual([{ text: "Open the chat", url: BOT_LINK }]);
    expect(notice.link_preview_options).toEqual({ is_disabled: true });
    await h.clock.advance(29_999);
    expect(h.of("deleteMessage")).toHaveLength(1);
    await h.clock.advance(1);
    expect(h.of("deleteMessage")).toHaveLength(2);
    expect(h.of("deleteMessage")[1]).toEqual({ chat_id: groupChat().id, message_id: 7002 });
  });

  it("cleans the name in the notice", async () => {
    const h = harness();
    await h.send(inGroup("/rules", {}, { from: { ...MEMBER, first_name: "t.me/x" } }));
    expect(toGroup(h)[0]!.text).toBe("t me x, I sent you the answer in a private chat.");
  });

  it("still sends the answer when the group's cap allows no notice", async () => {
    const h = harness();
    for (let id = 2000; id < 2010; id++) await h.send(inGroup("/rules", {}, { from: person(id) }));
    await h.send(inGroup("/rules"));
    expect(toPerson(h)).toHaveLength(1);
    expect(toGroup(h)).toHaveLength(10);
    expect(h.of("deleteMessage")).toHaveLength(11);
  });

  it("counts against the person's private limit, and over it only removes the command", async () => {
    const h = harness();
    await h.send(inGroup("/rules"));
    await h.send(inGroup("/rules"));
    expect(h.sent()).toHaveLength(2);
    expect(h.of("deleteMessage")).toHaveLength(2);
    await h.clock.advance(500);
    await h.send(inGroup("/rules"));
    expect(toPerson(h)).toHaveLength(2);
    // The group's own limit, one notice per person in 10 seconds.
    expect(toGroup(h)).toHaveLength(1);
    await h.send(message("/rules"));
    expect(toPerson(h)).toHaveLength(2);
  });
});

describe("when the person cannot be written to", () => {
  it.each([
    ["/rules", "cmd_rules"],
    ["/start", "cmd_start"],
    ["/start faq_see-cards", "faq_see-cards"],
    ["/tables", "cmd_tables"],
    ["/player Mia_1", "cmd_player_Mia_1"],
    ["/player", "cmd_player"],
    ["/player <script>", "cmd_player"],
  ])("%s gives a button that asks for it (%s)", async (command, payload) => {
    const h = harness(closed);
    await h.send(inGroup(command));
    const notice = toGroup(h)[0]!;
    expect(toGroup(h)).toHaveLength(1);
    expect(notice.text).toBe(CLOSED);
    expect(buttons(notice)).toEqual([{ text: "Open the bot", url: `${BOT_LINK}?start=${payload}` }]);
    expect(h.of("deleteMessage")).toHaveLength(1);
    await h.clock.advance(30_000);
    expect(h.of("deleteMessage")).toHaveLength(2);
  });

  it.each([
    ["an anonymous admin", { sender_chat: groupChat() }, anonymous],
    ["a bot", {}, { id: 42, is_bot: true, first_name: "b" }],
  ])("gives %s the button without trying to write", async (_name, extra, from) => {
    const h = harness();
    await h.send(inGroup("/rules", extra, { from }));
    expect(h.sent().map((p) => p.chat_id)).toEqual([groupChat().id]);
    expect(urls(h.last())).toEqual([`${BOT_LINK}?start=cmd_rules`]);
    expect(h.of("deleteMessage")).toHaveLength(1);
  });
});

describe("start payloads", () => {
  const start = async (payload: string) => {
    const h = harness({ routes: ROUTES });
    await h.send(message(`/start ${payload}`));
    return h;
  };

  it.each(["help", "faq", "rules", "scam", "network", "site", "tables", "status", "chips", "top", "player"])("cmd_%s gives what the command gives", async (command) => {
    const direct = harness({ routes: ROUTES });
    await direct.send(message(`/${command}`));
    expect((await start(`cmd_${command}`)).sent()).toEqual(direct.sent());
  });

  it("cmd_player_<name> gives the player", async () => {
    expect((await start("cmd_player_Mia_1")).last().text).toContain("Hands: 1");
  });

  it("topic_<id> lists the topic's questions", async () => {
    const h = await start(`topic_${TOPICS[0].id}`);
    expect(h.last().text).toContain(TOPICS[0].title);
    expect(buttons(h.last()).map((b) => b.callback_data)).toContain("a:get-chips");
  });

  it("menu gives the topic list", async () => {
    const h = await start("menu");
    expect(h.last().text).toMatch(/^Pick a topic\./);
    expect(buttons(h.last()).map((b) => b.callback_data)).toEqual(TOPICS.map((t) => `t:${t.id}`));
  });

  it.each(["cmd_start","topic_nope", "faq_nope", "cmd_nope", "cmd_constructor", "cmd_report", "nonsense"])("%s gives the start menu", async (payload) => {
    const h = await start(payload);
    expect(h.last().text).toContain("I help with TelcoinPoker");
    expect(buttons(h.last()).map((b) => b.callback_data)).toEqual(TOPICS.map((t) => `t:${t.id}`));
  });
});

describe("a tap under an old message in the group", () => {
  it.each([
    ["m", "menu"],
    [`t:${TOPICS[0].id}`, `topic_${TOPICS[0].id}`],
    ["a:bots", "faq_bots"],
    ["a:nope", "menu"],
  ])("%s opens the private chat (%s), with no edit and no limit", async (data, payload) => {
    const h = harness();
    for (let i = 0; i < 3; i++) await h.send(tap(data, MEMBER, groupChat()));
    expect(h.of("answerCallbackQuery")).toEqual(Array(3).fill({ callback_query_id: "cb", url: `${BOT_LINK}?start=${payload}` }));
    expect(h.methods()).toEqual(Array(3).fill("answerCallbackQuery"));
  });

  it("still edits in private", async () => {
    const h = harness();
    await h.send(tap("a:bots", MEMBER, privateChat(MEMBER)));
    expect(h.of("editMessageText")).toHaveLength(1);
  });
});

describe("a typed reply to the bot in the group", () => {
  it("is answered in private and stays in the group", async () => {
    const h = harness();
    await h.send(inGroup("how do I get chips", toBot));
    expect(toPerson(h)[0]!.text).toContain("How do I get chips to play?");
    expect(toGroup(h).map((p) => p.text)).toEqual([SENT]);
    expect(h.of("deleteMessage")).toEqual([]);
    await h.clock.advance(30_000);
    expect(h.of("deleteMessage")).toEqual([{ chat_id: groupChat().id, message_id: 7002 }]);
  });

  it.each([
    ["how do I get chips", "faq_get-chips"],
    ["bots and session key", "menu"],
  ])("gives the button when the person cannot be written to: %s", async (text, payload) => {
    const h = harness(closed);
    await h.send(inGroup(text, toBot));
    expect(urls(toGroup(h)[0]!)).toEqual([`${BOT_LINK}?start=${payload}`]);
    expect(h.of("deleteMessage")).toEqual([]);
  });

  it("is met with silence when nothing matches", async () => {
    const h = harness();
    await h.send(inGroup("zzz", toBot));
    // The hygiene rules look up the admins for every group message.
    expect(h.methods().filter((method) => method !== "getChatAdministrators")).toEqual([]);
  });

  it("says nothing over the private limit", async () => {
    const h = harness();
    await h.send(message("/rules"));
    await h.send(inGroup("how do I get chips", toBot));
    expect(h.sent()).toHaveLength(1);
  });
});

it("answers in the admins' chat as before", async () => {
  const h = harness();
  await h.send(message("/rules", {}, { chat: groupChat(ADMIN_CHAT) }));
  expect(h.sent().map((p) => p.chat_id)).toEqual([ADMIN_CHAT]);
  expect(h.of("deleteMessage")).toEqual([]);
  expect(h.last().text).toContain("Group rules");
});
