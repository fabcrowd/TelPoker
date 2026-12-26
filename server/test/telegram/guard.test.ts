import { describe, expect, it } from "vitest";
import { ADMIN, ADMIN_CHAT, BOT_USER, GROUP, groupChat, harness, inGroup, message, OTHER_GROUP, WEB, type Harness } from "./harness";

const url = (text: string, extra: Record<string, unknown> = {}) => inGroup(text, { entities: [{ type: "url", offset: 0, length: text.length }], ...extra });
const hidden = (target: string) => inGroup("click", { entities: [{ type: "text_link", offset: 0, length: 5, url: target }] });
const deleted = async (update: object, h: Harness = harness()): Promise<number> => {
  await h.send(update);
  return h.of("deleteMessage").length;
};

describe("links", () => {
  it.each([
    `${WEB}/table/1`,
    "telcoinpoker.example/about",
    "https://TelcoinPoker.example./about",
    "https://adiri.telscan.io/tx/0x1",
    "https://www.telcoin.network/faucet",
    "https://t.me/tp_help_bot?start=faq_bots",
    "t.me/TP_Help_Bot",
    "https://t.me/c/1234567890/12",
  ])("keeps %s", async (link) => {
    expect(await deleted(url(link))).toBe(0);
  });

  it.each([
    "https://evil.example",
    "telcoinpoker.example.com",
    "https://sub.telcoinpoker.example",
    "https://telcoinpoker-example.com",
    "https://telcoinpoker.example@evil.example/x",
    "https://t.me/some_other_bot",
    "t.me/+abcdef",
    "https://t.me/c/999/1",
    "tg://resolve?domain=x",
    "evil.example:8080/x",
  ])("deletes %s", async (link) => {
    expect(await deleted(url(link))).toBe(1);
  });

  it("keeps the group's own t.me name and a listed extra host", async () => {
    const h = harness({ env: { allowedHosts: ["docs.example"] } });
    await h.send(message("t.me/tp_room/5", { entities: [{ type: "url", offset: 0, length: 14 }] }, { chat: { ...groupChat(), username: "tp_room" } }));
    await h.send(url("https://docs.example/x"));
    expect(h.of("deleteMessage")).toEqual([]);
  });

  it("checks hidden links, captions and edited messages", async () => {
    expect(await deleted(hidden("https://evil.example"))).toBe(1);
    expect(await deleted(hidden(`${WEB}/terms`))).toBe(0);
    expect(await deleted(inGroup(null, { photo: [], caption: "evil.example", caption_entities: [{ type: "url", offset: 0, length: 12 }] }))).toBe(1);
    expect(await deleted(inGroup("evil.example", { entities: [{ type: "url", offset: 0, length: 12 }] }, { edited: true }))).toBe(1);
  });

  it("deletes forwards, contacts, messages sent through a bot and in a channel's name", async () => {
    expect(await deleted(inGroup("x", { forward_origin: { type: "hidden_user", sender_user_name: "n", date: 0 } }))).toBe(1);
    expect(await deleted(inGroup(null, { contact: { phone_number: "1", first_name: "x" } }))).toBe(1);
    expect(await deleted(inGroup("x", { via_bot: { id: 3, is_bot: true, first_name: "b" } }))).toBe(1);
    expect(await deleted(inGroup("x", { sender_chat: { id: -100777, type: "channel", title: "c" } }))).toBe(1);
  });

  it("keeps the linked channel's posts, anonymous admins and admins", async () => {
    const linked = harness({ answer: (method) => (method === "getChat" ? { ok: true, result: { id: GROUP, type: "supergroup", linked_chat_id: -100777 } } : undefined) });
    expect(await deleted(inGroup("x", { sender_chat: { id: -100777, type: "channel", title: "c" } }), linked)).toBe(0);
    expect(await deleted(inGroup("x", { sender_chat: { id: -100778, type: "channel", title: "c" }, is_automatic_forward: true, forward_origin: { type: "channel" } }))).toBe(0);
    expect(await deleted(url("https://evil.example", { sender_chat: groupChat() }))).toBe(0);
    expect(await deleted(inGroup("https://evil.example", { entities: [{ type: "url", offset: 0, length: 20 }] }, { from: ADMIN }))).toBe(0);
  });

  it("sends one notice a minute per person, which deletes itself", async () => {
    const h = harness();
    await h.send(url("https://evil.example"));
    await h.send(url("https://evil.example"));
    expect(h.of("deleteMessage")).toHaveLength(2);
    expect(h.sent()).toHaveLength(1);
    await h.clock.advance(30_000);
    expect(h.of("deleteMessage")).toHaveLength(3);
    await h.clock.advance(31_000);
    await h.send(url("https://evil.example"));
    expect(h.sent()).toHaveLength(2);
  });

  it("does not run a command that carries a foreign link", async () => {
    const h = harness();
    await h.send(inGroup("/rules https://evil.example", { entities: [{ type: "bot_command", offset: 0, length: 6 }, { type: "url", offset: 7, length: 20 }] }));
    expect(h.sent().map((p) => p.text)).not.toEqual(expect.arrayContaining([expect.stringContaining("18")]));
  });

  it("caches the admin list for 5 minutes", async () => {
    const h = harness();
    await h.send(inGroup("a"));
    await h.send(inGroup("b"));
    expect(h.of("getChatAdministrators")).toHaveLength(1);
    await h.clock.advance(301_000);
    await h.send(inGroup("c"));
    expect(h.of("getChatAdministrators")).toHaveLength(2);
  });

  it("removes nothing while the admins are unknown", async () => {
    const h = harness({ answer: (method) => (method === "getChatAdministrators" ? { ok: false, error_code: 500, description: "x" } : undefined) });
    expect(await deleted(url("https://evil.example"), h)).toBe(0);
  });
});

describe("flood", () => {
  const burst = async (h: Harness, count: number, extra: Record<string, unknown> = {}, from?: object) => {
    for (let i = 0; i < count; i++) await h.send(inGroup("hi", extra, from ? { from } : {}));
  };

  it("mutes the eleventh message in 15 seconds for 10 minutes, with one notice", async () => {
    const h = harness();
    await burst(h, 10);
    expect(h.of("restrictChatMember")).toEqual([]);
    await burst(h, 1);
    expect(h.of("restrictChatMember")).toHaveLength(1);
    await burst(h, 3);
    expect(h.of("restrictChatMember")).toHaveLength(1);
    expect(h.of("restrictChatMember")[0]).toMatchObject({ permissions: { can_send_messages: false }, until_date: Math.floor(h.clock.time / 1000) + 600 });
    expect(h.sent()).toHaveLength(1);
  });

  it("allows a slower pace, one album and admins", async () => {
    const h = harness();
    await burst(h, 10);
    await h.clock.advance(16_000);
    await burst(h, 10);
    await h.clock.advance(16_000);
    await burst(h, 13, { media_group_id: "album", photo: [] });
    await h.clock.advance(16_000);
    await burst(h, 14, {}, ADMIN);
    expect(h.of("restrictChatMember")).toEqual([]);
  });
});

describe("report", () => {
  const report = () => inGroup("/report", { reply_to_message: { message_id: 42, date: 0, chat: groupChat(), from: { id: 600, is_bot: false, first_name: "Bad" }, text: "spam" } });

  it("copies the message to the admin chat, deletes the command and confirms", async () => {
    const h = harness();
    await h.send(report());
    expect(h.of("copyMessage")).toEqual([{ chat_id: ADMIN_CHAT, from_chat_id: GROUP, message_id: 42 }]);
    expect(h.sent()[0]).toMatchObject({ chat_id: ADMIN_CHAT });
    expect(h.sent()[0]!.text).toContain("Mia (500)");
    expect(h.sent()[0]!.text).toContain("Bad (600)");
    expect(h.of("deleteMessage")).toHaveLength(1);
    expect(h.sent()[1]!.chat_id).toBe(GROUP);
  });

  it("asks for a reply when there is none", async () => {
    const h = harness();
    await h.send(inGroup("/report"));
    expect(h.of("copyMessage")).toEqual([]);
    expect(h.last().text).toContain("Reply to");
  });

  it("does nothing without an admin chat", async () => {
    const h = harness({ env: { adminChatId: null } });
    await h.send(report());
    expect(h.calls.filter((c) => c.method !== "getChatAdministrators")).toEqual([]);
  });
});

describe("which groups it serves", () => {
  const added = (chat: object) => ({ my_chat_member: { chat, from: ADMIN, date: 0, old_chat_member: { status: "left", user: BOT_USER }, new_chat_member: { status: "member", user: BOT_USER } } });

  it("leaves another group, and does not answer there", async () => {
    const h = harness();
    await h.send(added(groupChat(OTHER_GROUP)));
    await h.send(message("/rules", {}, { chat: groupChat(OTHER_GROUP) }));
    expect(h.of("leaveChat")[0]).toEqual({ chat_id: OTHER_GROUP });
    expect(h.sent()).toEqual([]);
  });

  it("stays in its own group and in the admin chat", async () => {
    const h = harness();
    await h.send(added(groupChat()));
    await h.send(added(groupChat(ADMIN_CHAT)));
    await h.send(message("https://evil.example", { entities: [{ type: "url", offset: 0, length: 20 }] }, { chat: groupChat(ADMIN_CHAT) }));
    expect(h.of("leaveChat")).toEqual([]);
    expect(h.of("deleteMessage")).toEqual([]);
  });

  it("without a group id leaves none, logs id and title once, answers help and does not moderate", async () => {
    const h = harness({ env: { groupId: null } });
    await h.send(added(groupChat(OTHER_GROUP)));
    await h.send(message("/rules", {}, { chat: groupChat(OTHER_GROUP) }));
    await h.send(message("https://evil.example", { entities: [{ type: "url", offset: 0, length: 20 }] }, { chat: groupChat(OTHER_GROUP) }));
    expect(h.of("leaveChat")).toEqual([]);
    expect(h.of("deleteMessage")).toEqual([]);
    expect(h.sent()).toHaveLength(1);
    const logged = h.lines.filter((line) => line.includes(String(OTHER_GROUP)));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("TelcoinPoker");
  });
});
