// Gaps found in a cold review of the bot.
import type { Message } from "grammy/types";
import { describe, expect, it } from "vitest";
import { JOIN_TEXT, safeName } from "../../src/telegram/challenge";
import { FIELD_SETS } from "../../src/telegram/hygiene";
import { createAnswerLimit } from "../../src/telegram/limits";
import { createStrikes } from "../../src/telegram/strikes";
import { ADMIN, ADMIN_CHAT, BOT_USER, buttons, FakeClock, groupChat, harness, inGroup, MEMBER, message, privateChat, tap, type Harness } from "./harness";

const NAMES: Record<string, string> = { spade: "♠", heart: "♥", diamond: "♦", club: "♣", star: "★", circle: "●" };
const member = (status: string, extra: object = {}, user: object = MEMBER) => ({ status, user, ...extra });
const change = (before: object, after: object, extra: object = {}, from: object = MEMBER) => ({ chat_member: { chat: groupChat(), from, date: 0, old_chat_member: before, new_chat_member: after, ...extra } });
const joined = () => change(member("left"), member("member"));
const request = () => ({ chat_join_request: { chat: groupChat(), from: MEMBER, user_chat_id: MEMBER.id, date: 0 } });

function question(h: Harness, payload = h.sent().at(-1)!) {
  const wanted = NAMES[/[Tt]ap the (\w+)/.exec(payload.text)![1]!]!;
  const all = buttons(payload);
  return { right: all.find((b) => b.text === wanted)!.callback_data!, wrong: all.find((b) => b.text !== wanted)!.callback_data! };
}
const lastAlert = (h: Harness): string => h.of("answerCallbackQuery").at(-1)!.text;

describe("command answers are limited", () => {
  const person = (id: number) => ({ id, is_bot: false, first_name: "p" });

  const notices = (h: Harness) => h.sent().filter((p) => p.chat_id === groupChat().id);

  it("in the group: one notice per person in 10 seconds", async () => {
    const h = harness();
    await h.send(inGroup("/rules"));
    await h.clock.advance(9_000);
    await h.send(inGroup("/rules"));
    expect(notices(h)).toHaveLength(1);
    await h.clock.advance(1_000);
    await h.send(inGroup("/rules"));
    expect(notices(h)).toHaveLength(2);
  });

  it("in the group: ten notices a minute for everyone, which join requests do not count against", async () => {
    const h = harness();
    for (let id = 2000; id < 2014; id++) await h.send(inGroup("/rules", {}, { from: person(id) }));
    expect(notices(h)).toHaveLength(10);
    await h.send(request());
    expect(h.sent()).toHaveLength(25);
    await h.clock.advance(60_000);
    await h.send(inGroup("/rules", {}, { from: person(3000) }));
    expect(notices(h)).toHaveLength(11);
    expect(h.sent().filter((p) => p.text.includes("Group rules"))).toHaveLength(15);
  });

  it("in private: one per second and 30 a minute", async () => {
    const h = harness();
    await h.send(message("/rules"));
    await h.clock.advance(999);
    await h.send(message("/rules"));
    expect(h.sent()).toHaveLength(1);
    await h.clock.advance(1);
    await h.send(message("/rules"));
    expect(h.sent()).toHaveLength(2);
    for (let i = 0; i < 35; i++) {
      await h.clock.advance(1_000);
      await h.send(message("/rules"));
    }
    expect(h.sent()).toHaveLength(30);
    await h.clock.advance(60_000);
    await h.send(message("/rules"));
    expect(h.sent()).toHaveLength(31);
  });
});

describe("content that must not survive", () => {
  const evil = "https://evil.example";
  const entity = (type: string, text: string) => [{ type, offset: 0, length: text.length }];
  const poll = (fields: object) => inGroup(null, { poll: { id: "p", question: "q", options: [{ persistent_id: "1", text: "a", voter_count: 0 }], ...fields } });
  const removed = async (update: object): Promise<number> => {
    const h = harness();
    await h.send(update);
    return h.of("deleteMessage").length;
  };

  it.each([
    ["a reply that quotes another chat", inGroup("x", { external_reply: { origin: { type: "channel" }, chat: { id: -100777, type: "channel" } }, quote: { text: "q", position: 0 } })],
    ["a reply to a chat with no id", inGroup("x", { external_reply: { origin: { type: "hidden_user" } } })],
    ["a giveaway", inGroup(null, { giveaway: {} })],
    ["giveaway winners", inGroup(null, { giveaway_winners: {} })],
    ["an invoice", inGroup(null, { invoice: {} })],
    ["a story", inGroup(null, { story: {} })],
    ["a foreign link preview", inGroup("hello", { link_preview_options: { url: evil } })],
    ["a link in a poll explanation", poll({ explanation: evil, explanation_entities: entity("url", evil) })],
    ["a link in a poll question", poll({ question: evil, question_entities: entity("url", evil) })],
    ["a link in a poll option", poll({ options: [{ text: "a", text_entities: [{ type: "text_link", offset: 0, length: 1, url: evil }] }] })],
    ["a link in a poll description", poll({ description: evil, description_entities: entity("url", evil) })],
    ["a link attached to a poll option", poll({ options: [{ text: "a", media: { link: { url: evil } } }] })],
    ["a mention of another bot", inGroup("@Claim_BOT", { entities: entity("mention", "@Claim_BOT") })],
    ["a bot mention in a caption", inGroup(null, { photo: [], caption: "@xbot", caption_entities: entity("mention", "@xbot") })],
    ["a command for another bot", inGroup("/start@free_airdrop_bot", { entities: entity("bot_command", "/start@free_airdrop_bot") })],
  ])("deletes %s", async (_name, update) => {
    expect(await removed(update)).toBe(1);
  });

  it.each([
    ["a quote from this chat's other topic", inGroup("x", { external_reply: { origin: { type: "user" }, chat: groupChat() } })],
    ["a quote of this chat", inGroup("x", { quote: { text: "q", position: 0 } })],
    ["an allowed link preview", inGroup("hello", { link_preview_options: { url: "https://telcoinpoker.example/about" } })],
    ["this bot's mention", inGroup(`@${BOT_USER.username}`, { entities: entity("mention", `@${BOT_USER.username}`) })],
    ["a person's mention", inGroup("@robotics", { entities: entity("mention", "@robotics") })],
  ])("keeps %s", async (_name, update) => {
    expect(await removed(update)).toBe(0);
  });
});

describe("rich messages", () => {
  const rich = (...blocks: object[]) => inGroup(null, { rich_message: { blocks } });
  const paragraph = (text: unknown) => ({ type: "paragraph", text });
  const removed = async (update: object): Promise<number> => {
    const h = harness();
    await h.send(update);
    return h.of("deleteMessage").length;
  };

  it.each([
    ["a foreign link deep inside", rich({ type: "list", items: [{ blocks: [paragraph(["a ", { type: "bold", text: { type: "url", text: "here", url: "https://evil.example" } }])] }] })],
    ["a button that opens a foreign page", rich({ type: "buttons", buttons: [[{ text: "claim", web_app: { url: "https://evil.example" } }]] })],
    ["a mention of another bot", rich(paragraph({ type: "mention", text: "@claim_bot", username: "claim_bot" }))],
    ["a forwarded one", inGroup(null, { rich_message: { blocks: [] }, forward_origin: { type: "hidden_user" } })],
  ])("deletes %s", async (_name, update) => {
    expect(await removed(update)).toBe(1);
  });

  it("deletes one with allowed links too, since only text and photos may stay", async () => {
    expect(await removed(rich(paragraph({ type: "url", text: "site", url: "https://telcoinpoker.example/about" })))).toBe(1);
  });
});

describe("every field of grammY's message type is placed", () => {
  // The type keeps this list complete: a field that a new grammY version adds fails the typecheck here.
  const FIELDS: Record<keyof Message, true> = {
    message_id: true, message_thread_id: true, from: true, sender_chat: true, date: true, guest_query_id: true, business_connection_id: true,
    chat: true, is_topic_message: true, direct_messages_topic: true, sender_tag: true, receiver_user: true, ephemeral_message_id: true,
    sender_boost_count: true, sender_business_bot: true, forward_origin: true, is_automatic_forward: true, reply_to_message: true,
    reply_to_checklist_task_id: true, reply_to_poll_option_id: true, is_paid_post: true, external_reply: true, quote: true,
    reply_to_story: true, via_bot: true, guest_bot_caller_user: true, guest_bot_caller_chat: true, edit_date: true,
    has_protected_content: true, is_from_offline: true, author_signature: true, link_preview_options: true, effect_id: true,
    paid_star_count: true, reply_markup: true, caption: true, caption_entities: true, show_caption_above_media: true, media_group_id: true,
    has_media_spoiler: true, text: true, entities: true, rich_message: true, animation: true, audio: true, document: true, live_photo: true,
    paid_media: true, photo: true, sticker: true, story: true, video: true, video_note: true, voice: true, widget: true, contact: true,
    dice: true, game: true, poll: true, venue: true, location: true, checklist: true, checklist_tasks_done: true, checklist_tasks_added: true,
    community_chat_added: true, community_chat_joined: true, community_chat_removed: true, suggested_post_info: true,
    suggested_post_approved: true, suggested_post_approval_failed: true, suggested_post_declined: true, suggested_post_paid: true,
    suggested_post_refunded: true, ton_wallet_transfer: true, chat_owner_left: true, chat_owner_changed: true, new_chat_members: true,
    left_chat_member: true, new_chat_title: true, new_chat_photo: true, delete_chat_photo: true, group_chat_created: true,
    supergroup_chat_created: true, channel_chat_created: true, managed_bot_created: true, poll_option_added: true,
    poll_option_deleted: true, message_auto_delete_timer_changed: true, migrate_to_chat_id: true, migrate_from_chat_id: true,
    pinned_message: true, invoice: true, successful_payment: true, refunded_payment: true, users_shared: true, chat_shared: true,
    connected_website: true, write_access_allowed: true, passport_data: true, proximity_alert_triggered: true, boost_added: true,
    chat_background_set: true, forum_topic_created: true, forum_topic_edited: true, forum_topic_closed: true, forum_topic_reopened: true,
    general_forum_topic_hidden: true, general_forum_topic_unhidden: true, giveaway_created: true, giveaway: true, giveaway_winners: true,
    giveaway_completed: true, gift: true, gift_upgrade_sent: true, unique_gift: true, paid_message_price_changed: true,
    paid_messages_waived: true, direct_message_price_changed: true, video_chat_scheduled: true, video_chat_started: true,
    video_chat_ended: true, video_chat_participants_invited: true, web_app_data: true,
  };

  it("in one of the four sets", () => {
    expect(Object.keys(FIELDS).filter((key) => !FIELD_SETS.some((set) => set.has(key)))).toEqual([]);
  });

  it.each([
    "poll_option_added", "poll_option_deleted", "checklist_tasks_done", "checklist_tasks_added", "suggested_post_approved",
    "suggested_post_approval_failed", "suggested_post_declined", "suggested_post_paid", "suggested_post_refunded", "gift_upgrade_sent",
    "connected_website", "ton_wallet_transfer",
  ])("leaves the service message %s", async (kind) => {
    const h = harness();
    await h.send(inGroup(null, { [kind]: {} }));
    expect(h.of("deleteMessage")).toEqual([]);
  });
});

describe("only text and photos of a member may stay", () => {
  const removed = async (update: object): Promise<number> => {
    const h = harness();
    await h.send(update);
    return h.of("deleteMessage").length;
  };

  it.each([
    "sticker", "animation", "video", "audio", "voice", "video_note", "document", "poll", "checklist", "contact", "location", "venue",
    "dice", "game", "invoice", "giveaway", "story", "rich_message", "paid_media", "live_photo", "gift", "made_up_kind",
  ])("removes a %s", async (kind) => {
    expect(await removed(inGroup(null, { [kind]: {} }))).toBe(1);
  });

  it("removes a checklist whatever it says, and a known other kind beside text or a photo", async () => {
    expect(await removed(inGroup(null, { checklist: { title: "claim at evil.example", tasks: [] } }))).toBe(1);
    expect(await removed(inGroup("hello", { sticker: {} }))).toBe(1);
    expect(await removed(inGroup(null, { photo: [], live_photo: {} }))).toBe(1);
  });

  // Telegram adds fields to ordinary messages without notice. Deleting on one would empty the group of its members' text.
  it("keeps text that carries a field this code has never heard of, and names the field once in the log", async () => {
    const h = harness();
    await h.send(inGroup("hello", { made_up_field: 1 }));
    await h.send(inGroup("hello again", { made_up_field: 2 }));
    expect(h.of("deleteMessage")).toHaveLength(0);
    const named = h.lines.filter((line) => line.includes("made_up_field"));
    expect(named).toHaveLength(1);
    expect(named[0]).not.toContain("hello");
  });

  it.each([
    ["text", inGroup("hello", { message_thread_id: 3, is_topic_message: true, sender_boost_count: 1, sender_tag: "t" })],
    ["a photo", inGroup(null, { photo: [] })],
    ["a photo in an album with a caption", inGroup(null, { photo: [], caption: "hello", media_group_id: "a", has_media_spoiler: true, show_caption_above_media: true })],
    ["a join", inGroup(null, { new_chat_members: [MEMBER] })],
    ["a leave", inGroup(null, { left_chat_member: MEMBER })],
    // Telegram still sends the old names beside the new ones.
    ["a join as Telegram sends it", inGroup(null, { new_chat_members: [MEMBER], new_chat_member: MEMBER, new_chat_participant: MEMBER })],
    ["a leave as Telegram sends it", inGroup(null, { left_chat_member: MEMBER, left_chat_participant: MEMBER })],
    ["a service message with a field this code has never heard of", inGroup(null, { pinned_message: { message_id: 1 }, made_up_field: 1 })],
    ["a pin", inGroup(null, { pinned_message: { message_id: 1 } })],
    ["a boost", inGroup(null, { boost_added: { boost_count: 1 } })],
  ])("keeps %s", async (_name, update) => {
    expect(await removed(update)).toBe(0);
  });

  // The help handler removes it after answering it, so the rules here must have let it through.
  it("lets a command for this bot through", async () => {
    const h = harness();
    await h.send(inGroup("/rules@tp_help_bot", { entities: [{ type: "bot_command", offset: 0, length: 18 }] }));
    expect(h.sent()[0]!.text).toContain("Group rules");
    expect(h.sent().map((p) => p.text).join()).not.toContain("are removed");
  });
});

describe("button taps are limited", () => {
  const person = (id: number) => ({ id, is_bot: false, first_name: "p" });

  it("in the group: every tap is answered once, a person gets one page a second and the group ten notices a minute", async () => {
    const h = harness();
    for (let i = 0; i < 100; i++) await h.send(tap("m", MEMBER, groupChat()));
    for (let id = 2000; id < 2014; id++) await h.send(tap("a:bots", person(id), groupChat()));
    expect(h.of("editMessageText")).toHaveLength(0);
    expect(h.of("answerCallbackQuery")).toHaveLength(114);
    expect(h.sent().filter((p) => p.chat_id > 0)).toHaveLength(15);
    expect(h.sent().filter((p) => p.chat_id < 0)).toHaveLength(10);
  });

  it("in private: one per second, and the refused tap is told so", async () => {
    const h = harness();
    await h.send(tap("m"));
    await h.clock.advance(999);
    await h.send(tap("a:bots"));
    expect(h.of("editMessageText")).toHaveLength(1);
    expect(lastAlert(h)).toBe("Wait a second, then tap again.");
    await h.clock.advance(1);
    await h.send(tap("a:bots"));
    expect(h.of("editMessageText")).toHaveLength(2);
  });

  it("in the admins' chat, which keeps the group's limit: the wait is longer and is said so", async () => {
    const h = harness();
    await h.send(tap("m", ADMIN, groupChat(ADMIN_CHAT)));
    await h.clock.advance(1_000);
    await h.send(tap("a:bots", ADMIN, groupChat(ADMIN_CHAT)));
    expect(h.of("editMessageText")).toHaveLength(1);
    expect(lastAlert(h)).toBe("Wait a few seconds, then tap again.");
  });
});

describe("the answer limit's memory", () => {
  const group = { id: -1, type: "supergroup" };
  const own = (id: number) => ({ id, type: "private" });

  it("evicts the oldest person and never the group's count", () => {
    const limit = createAnswerLimit(new FakeClock(), 3);
    for (let id = 1; id <= 10; id++) expect(limit.admit(group, id)).toBe(true);
    for (const id of [21, 22, 23, 24]) expect(limit.admit(own(id), id)).toBe(true);
    expect(limit.admit(group, 11)).toBe(false);
    expect(limit.admit(own(24), 24)).toBe(false);
    expect(limit.admit(own(22), 22)).toBe(false);
    expect(limit.admit(own(21), 21)).toBe(true);
  });
});

describe("notices count against the group's cap", () => {
  const person = (id: number) => ({ id, is_bot: false, first_name: "p" });
  const link = (id: number) => inGroup("https://evil.example", { entities: [{ type: "url", offset: 0, length: 20 }] }, { from: person(id) });

  it("are skipped at the cap, while the message still goes and join questions still go out", async () => {
    const h = harness();
    for (let id = 2000; id < 2014; id++) await h.send(link(id));
    expect(h.of("deleteMessage")).toHaveLength(14);
    expect(h.sent()).toHaveLength(10);
    // The answer goes out in private; its notice in the group is left out.
    await h.send(inGroup("/rules", {}, { from: person(3000) }));
    expect(h.sent()).toHaveLength(11);
    expect(h.last().chat_id).toBe(3000);
    for (let i = 0; i < 11; i++) await h.send(inGroup("hi", {}, { from: person(4000) }));
    expect(h.of("restrictChatMember")).toHaveLength(1);
    expect(h.sent()).toHaveLength(11);
    await h.send(request());
    expect(h.sent()).toHaveLength(12);
  });
});

describe("the tap and the timer", () => {
  it("does not punish a right tap that the timer overtakes", async () => {
    const clock = new FakeClock();
    const h = harness({ clock, during: async (method) => void (method === "answerCallbackQuery" && (await clock.advance(2_000))) });
    await h.send(request());
    await clock.advance(239_000);
    const { right } = question(h);
    await h.send(tap(right));
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(h.of("approveChatJoinRequest")).toHaveLength(1);
  });
});

describe("a request an admin handles", () => {
  it.each([{ via_join_request: true }, { invite_link: { creates_join_request: true } }])("drops the question when the person is let in: %j", async (extra) => {
    const h = harness();
    await h.send(request());
    await h.send(change(member("left"), member("member"), extra, ADMIN));
    expect(h.of("editMessageText")).toEqual([{ chat_id: MEMBER.id, message_id: 7001, text: JOIN_TEXT.gone }]);
    await h.clock.advance(300_000);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
  });

  it("adds no strike and says nothing wrong when the request is already gone", async () => {
    const h = harness({ answer: (method) => (method === "declineChatJoinRequest" ? { ok: false, error_code: 400, description: "Bad Request: HIDE_REQUESTER_MISSING" } : undefined) });
    for (let i = 0; i < 3; i++) {
      await h.send(request());
      await h.clock.advance(240_000);
    }
    expect(h.of("editMessageText").map((c) => c.text)).toEqual([JOIN_TEXT.gone, JOIN_TEXT.gone, JOIN_TEXT.gone]);
    const asked = h.sent().length;
    await h.send(request());
    expect(h.sent()).toHaveLength(asked + 1);
  });
});

describe("only the latest question can be answered", () => {
  it("refuses a replaced question's buttons", async () => {
    const h = harness();
    await h.send(request());
    const old = question(h);
    await h.clock.advance(1_000);
    await h.send(request());
    await h.send(tap(old.right));
    await h.send(tap(old.wrong));
    expect(h.of("approveChatJoinRequest")).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(lastAlert(h)).toBe(JOIN_TEXT.gone);
    await h.send(tap(question(h).right));
    expect(h.of("approveChatJoinRequest")).toHaveLength(1);
  });

  it("refuses a dropped question's buttons", async () => {
    const h = harness();
    await h.send(request());
    const old = question(h);
    await h.send(change(member("left"), member("member"), {}, ADMIN));
    await h.send(tap(old.wrong));
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(lastAlert(h)).toBe(JOIN_TEXT.gone);
  });
});

describe("names", () => {
  it("are cut by code points", () => {
    expect(safeName(`${"a".repeat(31)}\u{2000B}b`)).toBe(`${"a".repeat(31)}\u{2000B}`);
  });

  it("are cleaned in a report", async () => {
    const h = harness();
    const bad = { id: 600, is_bot: false, first_name: "t.me/x evil.example" };
    await h.send(inGroup("/report", { reply_to_message: { message_id: 4, date: 0, chat: groupChat(), from: bad, text: "x" } }));
    expect(h.sent()[0]!.text).toContain("t me x evil example (600)");
    expect(h.sent()[0]!.link_preview_options).toEqual({ is_disabled: true });
  });
});

describe("strikes are bounded", () => {
  it("forgets the oldest person over the cap, and old failures on a write", () => {
    const clock = new FakeClock();
    const strikes = createStrikes(clock, 3);
    strikes.add(1);
    strikes.add(1);
    for (const user of [2, 3, 4]) strikes.add(user);
    expect(strikes.size()).toBe(3);
    strikes.add(1);
    expect(strikes.blocked(1)).toBe(false);
    clock.time += 25 * 3_600_000;
    strikes.add(9);
    expect(strikes.size()).toBe(1);
  });
});

describe("calls to the site do not hold up the update loop", () => {
  const hanging = (seen: AbortSignal[]): typeof fetch =>
    ((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        seen.push(init!.signal!);
        init!.signal!.addEventListener("abort", () => reject(new Error("aborted")));
      })) as typeof fetch;
  const person = (id: number) => ({ id, is_bot: false, first_name: "p" });
  const ask = (h: Harness, id: number) => h.push(message("/tables", {}, { from: person(id), chat: privateChat(person(id)) }));

  it("returns at once, gives up after 4 seconds, and keeps 8 in flight at most", async () => {
    const seen: AbortSignal[] = [];
    const h = harness({ fetch: hanging(seen) });
    for (let id = 1; id <= 9; id++) await ask(h, id);
    expect(h.sent().map((p) => p.chat_id)).toEqual([9]);
    expect(h.last().text).toContain("busy");
    await h.clock.advance(3_999);
    expect(seen[0]!.aborted).toBe(false);
    await h.clock.advance(1);
    await h.settle();
    expect(h.sent()).toHaveLength(9);
    expect(h.sent()[1]!.text).toContain("did not answer");
    await ask(h, 10);
    expect(h.last().text).not.toContain("busy");
  }, 2_000);

  it("asks about a name only when the shared rules allow it, and keeps a not-found answer", async () => {
    const h = harness({ routes: { "/api/players/Nobody": { status: 404, body: { success: false } } } });
    for (const name of ["ab", "a__b", "name_", "the_admin", "Nobody", "Nobody"]) {
      await h.send(message(`/player ${name}`));
      await h.clock.advance(2_100);
    }
    expect(h.fetched).toEqual(["/api/players/Nobody?period=all"]);
  });
});
