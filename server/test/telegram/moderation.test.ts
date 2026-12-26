// The admins' commands: who may use them, on whom, and what the group and the admins hear.
import { describe, expect, it } from "vitest";
import { configureBot } from "../../src/telegram/startup";
import { ADMIN, ADMIN_CHAT, BOT_USER, env, GROUP, groupChat, harness, inGroup, MEMBER, tap, type Options } from "./harness";

const HELPER = { id: 2, is_bot: false, first_name: "Hal" } as const;
const PERMISSIONS = { can_send_messages: true, can_send_photos: true, can_send_polls: false };

type Status = { status: string; [right: string]: unknown };
/** getChatMember answers by id; the creator is Ada, everybody else a member. */
const world =
  (statuses: Partial<Record<number, Status | "unreadable">> = {}, more?: Options["answer"]): Options["answer"] =>
  (method, payload) => {
    const custom = more?.(method, payload);
    if (custom !== undefined) return custom;
    if (method === "getChat") return { ok: true, result: { id: GROUP, type: "supergroup", permissions: PERMISSIONS } };
    if (method !== "getChatMember") return undefined;
    const id = payload.user_id as number;
    const status = statuses[id] ?? { status: id === ADMIN.id ? "creator" : "member" };
    if (status === "unreadable") return { ok: false, error_code: 400, description: "Bad Request: user not found" };
    const user = [ADMIN, HELPER, MEMBER, BOT_USER].find((u) => u.id === id) ?? { id, is_bot: false, first_name: `p${id}` };
    return { ok: true, result: { ...status, user } };
  };

const bot = (statuses: Partial<Record<number, Status | "unreadable">> = {},more?: Options["answer"]) => harness({ answer: world(statuses, more) });
type H = ReturnType<typeof bot>;

const quoted = (from: object = MEMBER, extra: object = {}) => ({ reply_to_message: { message_id: 42, date: 0, chat: groupChat(), from, text: "x", ...extra } });
const command = (h: H, text: string, extra: Record<string, unknown> = quoted(),from: object = ADMIN) => h.send(inGroup(text, extra, { from }));
const inChatOf = (h: H, chat: number) => h.sent().filter((p) => p.chat_id === chat).map((p) => p.text as string);
const ACTIONS = ["restrictChatMember", "banChatMember", "unbanChatMember"];
const actions = (h: H) => h.calls.filter((c) => ACTIONS.includes(c.method));
const now = (h: H) => Math.floor(h.clock.time / 1000);

describe("who may command", () => {
  it.each([
    ["a member", {}],
    ["an admin without the right to restrict", { [MEMBER.id]: { status: "administrator", can_delete_messages: true } }],
  ])("deletes the command of %s and does nothing else", async (_what, statuses) => {
    const h = bot(statuses);
    await command(h, "/ban", quoted(HELPER), MEMBER);
    expect(actions(h)).toEqual([]);
    expect(h.sent()).toEqual([]);
    expect(h.of("deleteMessage")).toHaveLength(1);
  });

  it("asks Telegram afresh each time, and obeys an admin with the right", async () => {
    const statuses: Record<number, Status> = { [HELPER.id]: { status: "administrator", can_restrict_members: true } };
    const h = bot(statuses);
    await command(h, "/ban", quoted(), HELPER);
    expect(h.of("banChatMember")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id, revoke_messages: true }]);
    statuses[HELPER.id] = { status: "member" };
    await command(h, "/ban", quoted(), HELPER);
    expect(h.of("banChatMember")).toHaveLength(1);
  });

  it("does nothing while Telegram cannot say who calls", async () => {
    const h = bot({ [ADMIN.id]: "unreadable" });
    await command(h, "/ban");
    expect(h.methods().filter((m) => m !== "getChatMember" && m !== "getChatAdministrators")).toEqual([]);
  });

  it("tells an anonymous admin to switch anonymity off", async () => {
    const h = bot();
    await command(h, "/ban", { ...quoted(), sender_chat: groupChat() }, { id: 1087968824, is_bot: true, first_name: "Group" });
    expect(actions(h)).toEqual([]);
    expect(inChatOf(h, GROUP)[0]).toMatch(/anonymous/i);
  });
});

describe("whom", () => {
  it.each([
    ["an admin", { [HELPER.id]: { status: "administrator" } }, HELPER],
    ["the creator", {}, ADMIN],
    ["this bot", {}, BOT_USER],
    ["a person whose status cannot be read", { [HELPER.id]: "unreadable" as const }, HELPER],
  ])("never acts on %s", async (_what, statuses, target) => {
    const h = bot(statuses);
    await command(h, "/ban", quoted(target));
    await command(h, "/del", quoted(target));
    expect(actions(h)).toEqual([]);
    expect(h.of("deleteMessage").map((p) => p.message_id)).not.toContain(42);
  });

  it("takes a text mention or a numeric id, and not an @username or a topic's first message", async () => {
    const h = bot();
    await h.send(inGroup("/ban Mia spam", { entities: [{ type: "bot_command", offset: 0, length: 4 }, { type: "text_mention", offset: 5, length: 3, user: MEMBER }] }, { from: ADMIN }));
    await command(h, "/ban 777", {});
    expect(h.of("banChatMember").map((p) => p.user_id)).toEqual([MEMBER.id, 777]);
    expect(inChatOf(h, ADMIN_CHAT)[0]).toContain("Reason: spam");
    await command(h, "/ban @mia_k", {});
    await command(h, "/ban", quoted(MEMBER, { forum_topic_created: { name: "t", icon_color: 1 } }));
    expect(h.of("banChatMember")).toHaveLength(2);
    expect(inChatOf(h, GROUP).filter((t) => t === "Reply to a message of that person.")).toHaveLength(2);
  });
});

describe("the commands", () => {
  it.each([
    ["/mute", 3600],
    ["/mute 10m", 600],
    ["/mute 2h", 7200],
    ["/mute 3d", 259_200],
    ["/mute 365d", 31_536_000],
    ["/mute too loud", 3600],
  ])("%s mutes for %i seconds", async (text, seconds) => {
    const h = bot();
    await command(h, text);
    expect(h.of("restrictChatMember")).toEqual([expect.objectContaining({ user_id: MEMBER.id, until_date: now(h) + seconds })]);
    expect(h.of("restrictChatMember")[0]!.permissions.can_send_messages).toBe(false);
  });

  it.each(["/mute 0m", "/mute 366d", "/mute 5w", "/mute 10"])("%s is explained and does nothing", async (text) => {
    const h = bot();
    await command(h, text);
    expect(actions(h)).toEqual([]);
    expect(inChatOf(h, GROUP)[0]).toContain("10m");
  });

  it("unmutes to the group's own permissions", async () => {
    const h = bot();
    await command(h, "/unmute");
    expect(h.of("restrictChatMember")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id, permissions: PERMISSIONS, use_independent_chat_permissions: true }]);
  });

  it("kicks by ban and unban, and unbans only the banned", async () => {
    const h = bot();
    await command(h, "/kick");
    expect(actions(h).map((c) => c.method)).toEqual(["banChatMember", "unbanChatMember"]);
    await command(h, "/unban 777", {});
    expect(h.of("unbanChatMember")[1]).toEqual({ chat_id: GROUP, user_id: 777, only_if_banned: true });
    const banned = bot({ [MEMBER.id]: { status: "kicked" } });
    await command(banned, "/kick");
    expect(actions(banned)).toEqual([]);
  });

  it("deletes the replied-to message and the command", async () => {
    const h = bot();
    await command(h, "/del");
    expect(h.of("deleteMessage").map((p) => p.message_id)).toContain(42);
    expect(h.of("deleteMessage")).toHaveLength(2);
  });

  it("mutes for 24 hours at the third warning in 7 days, and starts again", async () => {
    const h = bot();
    await command(h, "/warn");
    await command(h, "/warn");
    await command(h, "/unwarn");
    await command(h, "/warn");
    expect(h.of("restrictChatMember")).toEqual([]);
    await command(h, "/warn");
    expect(h.of("restrictChatMember")).toEqual([expect.objectContaining({ user_id: MEMBER.id, until_date: now(h) + 86_400 })]);
    await h.clock.advance(60_000);
    await command(h, "/warns");
    expect(inChatOf(h, GROUP).at(-1)).toContain("0 of 3");
  });

  it("forgets a warning after 7 days", async () => {
    const h = bot();
    await command(h, "/warn");
    await command(h, "/warn");
    await h.clock.advance(7 * 86_400_000);
    await command(h, "/warn");
    expect(h.of("restrictChatMember")).toEqual([]);
  });

  it("removes the command, shows a short notice and tells the admins who, what and whom", async () => {
    const h = bot();
    await command(h, "/ban see https://evil.example @x");
    expect(h.of("deleteMessage")).toHaveLength(1);
    const notice = h.sent().find((p) => p.chat_id === GROUP)!;
    expect(notice.parse_mode).toBe("HTML");
    expect(notice.text).toContain(`tg://user?id=${MEMBER.id}`);
    expect(inChatOf(h, ADMIN_CHAT)).toEqual([`Ada (1): /ban of Mia (500). Done. Reason: see https evil example x.`]);
    await h.clock.advance(30_000);
    expect(h.of("deleteMessage")).toHaveLength(2);
  });

  it("says when an action failed", async () => {
    const h = bot({}, (method) => (method === "banChatMember" ? { ok: false, error_code: 400, description: "x" } : undefined));
    await command(h, "/ban");
    expect(inChatOf(h, ADMIN_CHAT)[0]).toContain("Failed");
    expect(inChatOf(h, GROUP)[0]).toContain("did not work");
  });

  it("tells the admins also when the group's notices are used up, and never holds these lines back", async () => {
    const h = bot();
    for (let i = 0; i < 30; i++) await command(h, "/warns");
    expect(inChatOf(h, GROUP)).toHaveLength(10);
    expect(inChatOf(h, ADMIN_CHAT)).toHaveLength(30);
  });

  it("is answered in the served group only", async () => {
    const h = bot();
    await h.send({ message: { message_id: 5, date: 0, chat: { id: ADMIN_CHAT, type: "supergroup", title: "a" }, from: ADMIN, text: "/ban 777", entities: [{ type: "bot_command", offset: 0, length: 4 }] } });
    expect(actions(h)).toEqual([]);
  });
});

describe("a reply that names somebody else", () => {
  const OTHER = { id: 77_777, is_bot: false, first_name: "Otto" };
  const MIA = { id: 55_555, is_bot: false, first_name: "Mia" };
  const mentioned = (text: string, user: object, at: number) => [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }, { type: "text_mention", offset: at, length: 4, user }];

  it.each([
    ["a numeric id", "/ban 77777", {}],
    ["a text mention", "/ban Otto", { entities: mentioned("/ban Otto", OTHER, 5) }],
    ["an id on /del", "/del 77777", {}],
  ])("does nothing with %s", async (_what, text, extra) => {
    const h = bot();
    await command(h, text, { ...quoted(MIA), ...extra });
    expect(actions(h)).toEqual([]);
    expect(h.of("deleteMessage").map((p) => p.message_id)).not.toContain(42);
    expect(inChatOf(h, GROUP)).toEqual(["You replied to one person and named another. Do one of the two."]);
  });

  const tagged = (text: string, username: string) => {
    const offset = text.indexOf(`@${username}`, text.indexOf(" "));
    return { entities: [{ type: "bot_command", offset: 0, length: text.indexOf(" ") }, { type: "mention", offset, length: username.length + 1 }] };
  };
  const MIA_K = { ...MIA, username: "Mia" };

  it.each([
    ["/ban @otto", tagged("/ban @otto", "otto")],
    ["/del @otto", tagged("/del @otto", "otto")],
    ["/mute 10m 77777", {}],
    ["/ban 55555 and 77777, spam", {}],
    ["/ban spam, 77777.", {}],
    ["/del spam 77777", {}],
  ])("does nothing with %s", async (text, extra) => {
    const h = bot();
    await command(h, text, { ...quoted(MIA_K), ...extra });
    expect(actions(h)).toEqual([]);
    expect(h.of("deleteMessage").map((p) => p.message_id)).not.toContain(42);
    expect(inChatOf(h, GROUP)).toEqual(["You replied to one person and named another. Do one of the two."]);
  });

  it.each(["ban", "del"])("lets /%s name the replied person again, by @username or with the command's own suffix", async (name) => {
    const h = bot();
    await command(h, `/${name} @mia`, { ...quoted(MIA_K), ...tagged(`/${name} @mia`, "mia") });
    await command(h, `/${name}@${BOT_USER.username} spam`, quoted(MIA_K));
    expect(name === "ban" ? h.of("banChatMember") : h.of("deleteMessage").filter((p) => p.message_id === 42)).toHaveLength(2);
    expect(inChatOf(h, ADMIN_CHAT).at(-1)).toContain("Reason: spam.");
  });

  it("takes the same person named twice, and times and counts as before", async () => {
    const h = bot();
    await command(h, "/ban 55555", quoted(MIA));
    await command(h, "/ban Mia_", { ...quoted(MIA), entities: mentioned("/ban Mia_", MIA, 5) });
    expect(h.of("banChatMember").map((p) => p.user_id)).toEqual([MIA.id, MIA.id]);
    await command(h, "/mute 10m", quoted(MIA));
    await command(h, "/warn 3 times", quoted(MIA));
    expect(h.of("restrictChatMember")).toHaveLength(1);
    expect(inChatOf(h, ADMIN_CHAT).at(-1)).toContain("Reason: 3 times");
  });
});

describe("a forwarded command", () => {
  it.each([
    ["forwarded", { forward_origin: { type: "user", sender_user: ADMIN, date: 0 } }],
    ["sent through a bot", { via_bot: BOT_USER }],
  ])("is never carried out when %s", async (_what, extra) => {
    const h = bot();
    await command(h, "/ban", { ...quoted(), ...extra });
    await command(h, "/raid on", extra);
    expect(actions(h)).toEqual([]);
    expect(h.sent()).toEqual([]);
  });
});

describe("a banned person, or one who has left", () => {
  const banned = { [MEMBER.id]: { status: "kicked" } };

  it.each(["/mute", "/unmute", "/warn"])("%s does not touch a banned person", async (text) => {
    const h = bot(banned);
    await command(h, text);
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(inChatOf(h, GROUP)[0]).toMatch(/is banned\. Use \/unban first\.$/);
  });

  it.each([
    ["banned", { status: "kicked" }],
    ["gone", { status: "left" }],
    ["unreadable", "unreadable" as const],
  ])("is not muted by the third warning when %s by then", async (_what, status) => {
    const statuses: Partial<Record<number, Status | "unreadable">> = {};
    let reads = 0;
    // The command reads the status first; the mute reads it again.
    const h = bot(statuses, (method, payload) => {
      if (method === "getChatMember" && payload.user_id === MEMBER.id && ++reads === 4) statuses[MEMBER.id] = status;
      return undefined;
    });
    for (let i = 0; i < 3; i++) await command(h, "/warn");
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(inChatOf(h, ADMIN_CHAT).at(-1)).toContain("Failed");
  });

  it.each(["/mute", "/unmute"])("%s leaves a person who has left alone", async (text) => {
    const h = bot({ [MEMBER.id]: { status: "left" } });
    await command(h, text);
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(inChatOf(h, GROUP)[0]).toContain("not in the group");
  });
});

describe("the third warning and a longer mute", () => {
  const muted = (until_date: number) => ({ status: "restricted", is_member: true, can_send_messages: false, until_date });
  const warned = async (until: (h: H) => number) => {
    const statuses: Partial<Record<number, Status>> = {};
    const h = bot(statuses);
    statuses[MEMBER.id] = muted(until(h));
    for (let i = 0; i < 3; i++) await command(h, "/warn");
    return h;
  };

  it.each([
    ["for ever", () => 0],
    ["for three days", (h: H) => now(h) + 3 * 86_400],
  ])("leaves a mute that lasts %s", async (_what, until) => {
    const h = await warned(until);
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(inChatOf(h, GROUP).at(-1)).toContain("has 3 warnings and stays muted");
  });

  it("lengthens a shorter mute", async () => {
    const h = await warned((h) => now(h) + 3_600);
    expect(h.of("restrictChatMember")).toEqual([expect.objectContaining({ until_date: now(h) + 86_400 })]);
  });
});

describe("a ban of a person who is asking to join", () => {
  const request = { chat_join_request: { chat: groupChat(), from: MEMBER, user_chat_id: MEMBER.id, date: 0 } };

  it.each(["/ban 500", "/kick 500"])("%s declines the request, so that a right tap approves nothing", async (text) => {
    const h = bot();
    await h.send(request);
    const data = h.sent()[0]!.reply_markup.inline_keyboard.flat() as { callback_data: string }[];
    await command(h, text, {});
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id }]);
    for (const b of data) await h.send(tap(b.callback_data));
    await h.clock.advance(300_000);
    expect(h.of("approveChatJoinRequest")).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toHaveLength(1);
  });

  it.each(["/ban 500", "/kick 500"])("%s declines also a request from before a restart", async (text) => {
    const h = bot();
    await command(h, text, {});
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id }]);
  });

  it("says nothing in the log when there was no request", async () => {
    const h = bot({}, (method) => (method === "declineChatJoinRequest" ? { ok: false, error_code: 400, description: "Bad Request: HIDE_REQUESTER_MISSING" } : undefined));
    await command(h, "/ban");
    expect(h.of("declineChatJoinRequest")).toHaveLength(1);
    expect(h.lines).toEqual([]);
  });
});

describe("the command menus", () => {
  it("shows the admin commands to administrators only", async () => {
    const h = harness();
    await configureBot(h.bot.api, env());
    const lists = h.of("setMyCommands");
    const names = (p: Record<string, any>): string[] => p.commands.map((c: { command: string }) => c.command);
    const admins = lists.find((p) => p.scope.type === "chat_administrators")!;
    expect(admins.scope).toEqual({ type: "chat_administrators", chat_id: GROUP });
    expect(names(admins)).toEqual(expect.arrayContaining(["report", "warn", "unwarn", "warns", "mute", "unmute", "kick", "ban", "unban", "del", "raid"]));
    for (const other of lists.filter((p) => p !== admins)) expect(names(other)).not.toContain("ban");
  });
});
