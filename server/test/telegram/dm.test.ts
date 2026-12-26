// A help command in the group is answered in a direct message; the group only gets a short notice that deletes itself.
import { describe, expect, it } from "vitest";
import { TOPICS } from "../../src/telegram/answers";
import { API_DOWN_TEXT } from "../../src/telegram/texts";
import { ADMIN_CHAT, BOT_USER, buttons, groupChat, harness, inGroup, MEMBER, message, privateChat, tap, WEB, type Options } from "./harness";

const BOT_LINK = `https://t.me/${BOT_USER.username}`;
const MIA = `<a href="tg://user?id=${MEMBER.id}">Mia</a>`;
const SENT = `${MIA}, check your DMs for more information.`;
const CLOSED = `${MIA}, I answer in your DMs. Tap More topics, then Start.`;
const NOBODY = "I answer in your DMs. Tap More topics, then Start.";
/** The two buttons of every help notice in the group. */
const MORE = (payload: string) => [{ text: "More topics", callback_data: `p:${payload}` }, { text: "Play now", url: `${WEB}/` }];
const person = (id: number) => ({ id, is_bot: false, first_name: "p" });
const anonymous = { id: 1087968824, is_bot: true, first_name: "Group" };
const toBot = { reply_to_message: { message_id: 1, date: 0, chat: groupChat(), from: BOT_USER, text: "hi" } };
const ok = (data: unknown) => ({ body: { success: true, data } });
const ROUTES = {
  "/api/tables": ok([]),
  "/api/faucet": ok({ enabled: true, amountWei: "100000000000", available: true, claim: null }),
  "/api/leaderboard": ok([]),
  "/readyz": { body: { ok: true, database: true, tables: [] } },
  "/api/players/Mia_1": ok({ player: { username: "Mia_1", country: "US", memberSince: "2026-12-01T00:00:00.000Z", bot: false }, stats: { hands: 1, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null, cbet: null, wtsd: null, wsd: null, wwsf: null, af: null } }),
};

/** The person never started the bot. */
const closed: Options = {
  routes: ROUTES,
  answer: (method, payload) => (method === "sendMessage" && payload.chat_id > 0 ? { ok: false, error_code: 403, description: "Forbidden: bot can't initiate conversation with a user" } : undefined),
};

const toGroup = (h: ReturnType<typeof harness>) => h.sent().filter((p) => p.chat_id === groupChat().id);
const toPerson = (h: ReturnType<typeof harness>, id: number = MEMBER.id) => h.sent().filter((p) => p.chat_id === id);

describe("a help command in the group", () => {
  it.each(["/start", "/help", "/faq", "/rules", "/scam", "/network", "/site", "/tables", "/status", "/chips", "/top", "/player Mia_1"])(
    "%s is answered in private, as there, and the command is removed",
    async (command) => {
      const direct = harness({ routes: ROUTES });
      await direct.send(message(command));
      const h = harness({ routes: ROUTES });
      await h.send(inGroup(command));
      expect(direct.last().text).not.toBe(API_DOWN_TEXT);
      expect(toPerson(h)).toEqual([direct.last()]);
      expect(h.of("deleteMessage")).toEqual([{ chat_id: groupChat().id, message_id: expect.any(Number) }]);
      expect(toGroup(h).map((p) => p.text)).toEqual([SENT]);
    },
  );

  it("says in the group that the answer was sent, with a button, for 30 seconds", async () => {
    const h = harness();
    await h.send(inGroup("/rules"));
    const notice = toGroup(h)[0]!;
    expect(notice.text).toBe(SENT);
    expect(notice.parse_mode).toBe("HTML");
    expect(buttons(notice)).toEqual(MORE("menu"));
    // Both on one row.
    expect(notice.reply_markup.inline_keyboard).toHaveLength(1);
    expect(notice.link_preview_options).toEqual({ is_disabled: true });
    await h.clock.advance(29_999);
    expect(h.of("deleteMessage")).toHaveLength(1);
    await h.clock.advance(1);
    expect(h.of("deleteMessage")).toHaveLength(2);
    expect(h.of("deleteMessage")[1]).toEqual({ chat_id: groupChat().id, message_id: 7002 });
  });

  it("addresses a person by @username, and one without it by a cleaned, linked name", async () => {
    const h = harness();
    await h.send(inGroup("/rules", {}, { from: { ...MEMBER, username: "mia_k" } }));
    expect(toGroup(h)[0]!.text).toBe("@mia_k, check your DMs for more information.");
    const odd = harness();
    await odd.send(inGroup("/rules", {}, { from: { ...MEMBER, first_name: "<b>t.me/x</b>" } }));
    expect(toGroup(odd)[0]!.text).toBe(`<a href="tg://user?id=${MEMBER.id}">b t me x b</a>, check your DMs for more information.`);
  });

  it("does not remove the bot's own notice", async () => {
    // Telegram never hands a bot its own messages; this holds also if it did, the bot being an admin.
    const h = harness({ answer: (method) => (method === "getChatAdministrators" ? { ok: true, result: [{ status: "administrator", user: BOT_USER }] } : undefined) });
    await h.send(inGroup(SENT, { reply_markup: { inline_keyboard: [MORE("menu")] } }, { from: BOT_USER }));
    expect(h.of("deleteMessage")).toEqual([]);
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
    await h.clock.advance(1_000);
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
    expect(buttons(notice)).toEqual(MORE(payload));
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
    expect(h.last().text).toBe(NOBODY);
    expect(buttons(h.last())).toEqual(MORE("cmd_rules"));
    expect(h.of("deleteMessage")).toHaveLength(1);
  });
});

describe("when neither the answer nor the notice can be posted", () => {
  const useUpTheCap = async (h: ReturnType<typeof harness>) => {
    for (let id = 2000; id < 2010; id++) await h.send(inGroup("/rules", {}, { from: person(id) }));
    expect(toGroup(h)).toHaveLength(10);
    expect(h.of("deleteMessage")).toHaveLength(10);
  };

  it.each([
    ["a person who never started the bot", {}, MEMBER],
    ["a sender that is no person", { sender_chat: groupChat() }, anonymous],
  ])("keeps the command of %s when the group's cap is used up", async (_name, extra, from) => {
    const h = harness(closed);
    await useUpTheCap(h);
    await h.send(inGroup("/rules", extra, { from }));
    expect(toGroup(h)).toHaveLength(10);
    expect(h.of("deleteMessage")).toHaveLength(10);
  });

  it("keeps the command when the notice cannot be sent", async () => {
    const h = harness({ answer: (method) => (method === "sendMessage" ? { ok: false, error_code: 403, description: "Forbidden" } : undefined) });
    await h.send(inGroup("/rules"));
    expect(toGroup(h)).toHaveLength(1);
    expect(h.of("deleteMessage")).toEqual([]);
  });

  it("says nothing new while the person's notice is still there, and removes the command", async () => {
    const h = harness(closed);
    await h.send(inGroup("/rules"));
    await h.clock.advance(28_999);
    await h.send(inGroup("/rules"));
    expect(toGroup(h).map((p) => p.text)).toEqual([CLOSED]);
    // Both commands are removed, and so is the first notice later.
    expect(h.of("deleteMessage")).toHaveLength(2);
    await h.clock.advance(1_001);
    await h.send(inGroup("/rules"));
    expect(toGroup(h).map((p) => p.text)).toEqual([CLOSED, CLOSED]);
  });

  it("does not let one person who never started the bot take all the group's notices", async () => {
    const h = harness(closed);
    for (let i = 0; i < 20; i++) {
      await h.send(inGroup("/help"));
      await h.clock.advance(6_000);
    }
    expect(toGroup(h)).toHaveLength(4);
    await h.send(inGroup("/rules", {}, { from: person(2000) }));
    expect(toGroup(h)).toHaveLength(5);
  });

  it("keys the wait of a sender that is no person by its chat", async () => {
    const h = harness();
    const asChat = (id: number) => inGroup("/rules", { sender_chat: { id, type: "channel", title: "c" } }, { from: anonymous });
    await h.send(asChat(-100500));
    await h.send(asChat(-100500));
    await h.send(asChat(-100600));
    expect(toGroup(h)).toHaveLength(2);
  });

  it("starts no wait when the notice could not be sent", async () => {
    let fail = true;
    const h = harness({ answer: (method, payload) => (method === "sendMessage" && (payload.chat_id > 0 || fail) ? { ok: false, error_code: 403, description: "Forbidden" } : undefined) });
    await h.send(inGroup("/rules"));
    expect(h.of("deleteMessage")).toEqual([]);
    fail = false;
    await h.clock.advance(1_000);
    await h.send(inGroup("/rules"));
    expect(toGroup(h)).toHaveLength(2);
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
    expect(direct.last().text).not.toBe(API_DOWN_TEXT);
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

describe("a tap under a message in the group", () => {
  const PAGES = [
    ["p:menu", "menu"],
    ["p:cmd_rules", "cmd_rules"],
    ["p:cmd_tables", "cmd_tables"],
    ["p:faq_bots", "faq_bots"],
    ["m", "menu"],
    [`t:${TOPICS[0].id}`, `topic_${TOPICS[0].id}`],
    ["a:bots", "faq_bots"],
    ["a:nope", "menu"],
  ] as const;

  it.each(PAGES)("%s sends the page (%s) to the tapper, says so, and tells the group", async (data, payload) => {
    const direct = harness({ routes: ROUTES });
    await direct.send(message(`/start ${payload}`));
    const h = harness({ routes: ROUTES });
    await h.send(tap(data, MEMBER, groupChat()));
    expect(toPerson(h)).toEqual([direct.last()]);
    expect(h.of("answerCallbackQuery")).toEqual([{ callback_query_id: "cb", text: "Check your DMs." }]);
    expect(toGroup(h).map((p) => p.text)).toEqual([SENT]);
    expect(h.of("editMessageText")).toEqual([]);
  });

  it.each(PAGES)("%s opens the private chat (%s) for a person the bot cannot write to", async (data, payload) => {
    const h = harness(closed);
    await h.send(tap(data, MEMBER, groupChat()));
    expect(h.of("answerCallbackQuery")).toEqual([{ callback_query_id: "cb", url: `${BOT_LINK}?start=${payload}` }]);
    expect(toGroup(h)).toEqual([]);
  });

  it("sends at most one page a second to one person", async () => {
    const h = harness();
    await h.send(tap("p:menu", MEMBER, groupChat()));
    await h.clock.advance(999);
    await h.send(tap("p:menu", MEMBER, groupChat()));
    expect(toPerson(h)).toHaveLength(1);
    expect(h.of("answerCallbackQuery").at(-1)!.text).toBe("Wait a second, then tap again.");
    await h.clock.advance(1);
    await h.send(tap("p:menu", MEMBER, groupChat()));
    expect(toPerson(h)).toHaveLength(2);
    // The group heard it once in these 10 seconds; the toast says it each time.
    expect(toGroup(h)).toHaveLength(1);
    expect(h.of("answerCallbackQuery").at(-1)!.text).toBe("Check your DMs.");
  });

  it("is answered once when the group's notice cannot be sent", async () => {
    const h = harness({ answer: (method, payload) => (method === "sendMessage" && payload.chat_id < 0 ? { ok: false, error_code: 400, description: "x" } : undefined) });
    await h.send(tap("p:menu", MEMBER, groupChat()));
    expect(h.of("answerCallbackQuery")).toHaveLength(1);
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
    expect(buttons(toGroup(h)[0]!)).toEqual(MORE(payload));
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
