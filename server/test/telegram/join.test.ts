import { describe, expect, it } from "vitest";
import { createChallenge, SYMBOLS } from "../../src/telegram/challenge";
import { ADMIN, ADMIN_CHAT, BOT_USER, buttons, FakeClock, GROUP, groupChat, harness, message, inGroup, MEMBER, privateChat, tap, TOKEN, type Harness } from "./harness";

const request = (user: object = MEMBER) => ({ chat_join_request: { chat: groupChat(), from: user, user_chat_id: (user as { id: number }).id, date: 0 } });
const member = (status: string, extra: object = {}, user: object = MEMBER) => ({ status, user, ...extra });
const change = (before: object, after: object, extra: object = {}, from: object = MEMBER) => ({ chat_member: { chat: groupChat(), from, date: 0, old_chat_member: before, new_chat_member: after, ...extra } });
const joined = (extra: object = {}, user: object = MEMBER) => change(member("left", {}, user), member("member", {}, user), extra, user);

const NAMES: Record<string, string> = { spade: "♠", heart: "♥", diamond: "♦", club: "♣", star: "★", circle: "●" };

/** The last question's buttons, split by the symbol its text asks for. */
function question(h: Harness) {
  const payload = h.sent().at(-1)!;
  const wanted = NAMES[/[Tt]ap the (\w+)/.exec(payload.text)![1]!]!;
  const all = buttons(payload);
  return { payload, all, right: all.find((b) => b.text === wanted)!.callback_data!, wrong: all.find((b) => b.text !== wanted)!.callback_data! };
}

describe("challenge", () => {
  const challenge = createChallenge(TOKEN);
  const expiry = 1_800_000_240;

  it("has six opaque buttons, shuffled per question, within 64 bytes", () => {
    const orders = new Set<string>();
    for (let user = 1; user <= 40; user++) {
      const q = challenge.question(GROUP, user, expiry);
      expect(q.buttons).toHaveLength(6);
      expect([...q.buttons.map((b) => b.label)].sort()).toEqual([...SYMBOLS.map((s) => s.label)].sort());
      orders.add(q.buttons.map((b) => b.label).join(""));
      for (const b of q.buttons) {
        expect(Buffer.byteLength(b.data)).toBeLessThanOrEqual(64);
        for (const s of SYMBOLS) expect(b.data).not.toContain(s.name);
      }
      // Only the last field differs, so a button does not say which symbol it is.
      expect(new Set(q.buttons.map((b) => b.data.split(".").slice(0, -1).join("."))).size).toBe(1);
      expect(new Set(q.buttons.map((b) => b.data.split(".").at(-1))).size).toBe(6);
      const right = q.buttons.filter((b) => challenge.read(b.data, user)?.right);
      expect(right.map((b) => b.label)).toEqual([q.target.label]);
    }
    expect(orders.size).toBeGreaterThan(5);
  });

  it("is bound to the user, the chat and the expiry", () => {
    const [button] = challenge.question(GROUP, 500, expiry).buttons;
    expect(challenge.read(button!.data, 500)).toMatchObject({ chatId: GROUP, expiry });
    expect(challenge.read(button!.data, 501)).toBeNull();
    const parts = button!.data.split(".");
    expect(challenge.read([...parts.slice(0, 2), (GROUP - 1).toString(36), ...parts.slice(3)].join("."), 500)).toBeNull();
    expect(challenge.read([...parts.slice(0, 3), (expiry + 600).toString(36), ...parts.slice(4)].join("."), 500)).toBeNull();
    expect(createChallenge("1:other").read(button!.data, 500)).toBeNull();
    for (const junk of ["", "j", "j.a.b.c", "a:get-chips"]) expect(challenge.read(junk, 500)).toBeNull();
  });
});

describe("join requests", () => {
  const setup = async (h: Harness = harness()) => {
    await h.send(request());
    return { h, ...question(h) };
  };

  it("asks in the private chat and approves the right tap, once", async () => {
    const { h, payload, right } = await setup();
    expect(payload.chat_id).toBe(MEMBER.id);
    await h.send(tap(right));
    expect(h.of("approveChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id }]);
    await h.send(tap(right));
    expect(h.of("approveChatJoinRequest")).toHaveLength(1);
    await h.clock.advance(300_000);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
  });

  const START = `https://t.me/${BOT_USER.username}?start=welcome`;

  it("shows the help bot's start button in the question's own message, after the approval", async () => {
    const { h, right } = await setup();
    await h.send(tap(right));
    expect(h.of("editMessageText")).toEqual([
      { chat_id: MEMBER.id, message_id: 7001, text: "You are in. Welcome to TelcoinPoker!\nPress the button, then Start: I will show you how to get to a table and answer your questions here.", reply_markup: expect.anything() },
    ]);
    expect(buttons(h.of("editMessageText")[0]!)).toEqual([{ text: "Start the help bot", url: START }]);
    expect(h.methods().indexOf("approveChatJoinRequest")).toBeLessThan(h.methods().indexOf("editMessageText"));
    expect(h.sent()).toHaveLength(1);
  });

  it.each(["wrong", "late", "failed approval"])("shows no button after a %s", async (outcome) => {
    const h = harness({ answer: (method) => (outcome === "failed approval" && method === "approveChatJoinRequest" ? { ok: false, error_code: 400, description: "x" } : undefined) });
    const { right, wrong } = await setup(h);
    if (outcome === "late") await h.clock.advance(240_000);
    else await h.send(tap(outcome === "wrong" ? wrong : right));
    expect(h.of("editMessageText")).toHaveLength(1);
    expect(buttons(h.of("editMessageText")[0]!)).toEqual([]);
  });

  it("keeps the approval when the welcome cannot be shown", async () => {
    const h = harness({ answer: (method) => (method === "editMessageText" ? { ok: false, error_code: 400, description: "x" } : undefined) });
    const { right } = await setup(h);
    await h.send(tap(right));
    await h.clock.advance(300_000);
    expect(h.of("approveChatJoinRequest")).toHaveLength(1);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(h.lines).toHaveLength(1);
  });

  it("declines a wrong tap and takes no second tap", async () => {
    const { h, right, wrong } = await setup();
    await h.send(tap(wrong));
    expect(h.of("declineChatJoinRequest")).toEqual([{ chat_id: GROUP, user_id: MEMBER.id }]);
    await h.send(tap(right));
    expect(h.of("approveChatJoinRequest")).toEqual([]);
  });

  it("declines when 4 minutes pass without a tap", async () => {
    const { h } = await setup();
    await h.clock.advance(239_000);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    await h.clock.advance(1_000);
    expect(h.of("declineChatJoinRequest")).toHaveLength(1);
  });

  it("ignores a tap by another person and a forged button", async () => {
    const { h, right } = await setup();
    const other = { id: 501, is_bot: false, first_name: "Eve" };
    await h.send(tap(right, other, privateChat(other)));
    await h.send(tap(`${right.slice(0, -2)}zz`));
    expect(h.of("approveChatJoinRequest")).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(h.of("answerCallbackQuery")).toHaveLength(2);
  });

  it("still takes the right tap after a restart", async () => {
    const clock = new FakeClock();
    const { right } = await setup(harness({ clock }));
    const after = harness({ clock });
    await after.send(tap(right));
    expect(after.of("approveChatJoinRequest")).toHaveLength(1);
  });

  it("does not approve an expired button, also after a restart", async () => {
    const clock = new FakeClock();
    const { right } = await setup(harness({ clock }));
    const after = harness({ clock: Object.assign(new FakeClock(), { time: clock.time + 241_000 }) });
    await after.send(tap(right));
    expect(after.of("approveChatJoinRequest")).toEqual([]);
    expect(after.of("declineChatJoinRequest")).toHaveLength(1);
  });

  it("declines at once for 24 hours after three failures in 24 hours", async () => {
    const h = harness();
    await h.send(request());
    await h.send(tap(question(h).wrong));
    await h.clock.advance(1_000);
    await h.send(request());
    await h.clock.advance(240_000);
    await h.send(request());
    await h.send(tap(question(h).wrong));
    expect(h.of("declineChatJoinRequest")).toHaveLength(3);
    const asked = h.sent().length;
    await h.send(request());
    expect(h.sent()).toHaveLength(asked);
    expect(h.of("declineChatJoinRequest")).toHaveLength(4);
    await h.clock.advance(24 * 3_600_000);
    await h.send(request());
    expect(h.sent()).toHaveLength(asked + 1);
  });

  it("leaves the request for the admins when the question cannot be sent", async () => {
    const h = harness({ answer: (method) => (method === "sendMessage" ? { ok: false, error_code: 403, description: "Forbidden" } : undefined) });
    await h.send(request());
    await h.clock.advance(300_000);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
  });
});

describe("a join without a request", () => {
  const WARN = /Approve new members/;
  const toOthers = (h: Harness) => h.sent().filter((p) => !(p.chat_id === GROUP && String(p.text).startsWith("Welcome, ")));
  const lines = (h: Harness) => h.lines.filter((line) => WARN.test(line));
  const actions = (h: Harness) => ["restrictChatMember", "banChatMember", "unbanChatMember", "deleteMessage"].flatMap((method) => h.of(method));

  it("does nothing to the person, and warns the log and the admins once per run", async () => {
    const h = harness();
    await h.send(joined());
    await h.send(inGroup(null, { new_chat_members: [MEMBER] }));
    await h.send(joined({}, { id: 501, is_bot: false, first_name: "Eve" }));
    await h.send(change(member("left"), member("member"), {}, MEMBER));
    expect(lines(h)).toHaveLength(1);
    expect(lines(h)[0]).toContain('"level":"warn"');
    // Besides the welcome in the group (welcome.test.ts).
    expect(toOthers(h).map((p) => p.chat_id)).toEqual([ADMIN_CHAT]);
    expect(toOthers(h)[0]!.text).toMatch(WARN);
    expect(actions(h)).toEqual([]);
  });

  it("warns the log only when there is no admin chat", async () => {
    const h = harness({ env: { adminChatId: null } });
    await h.send(joined());
    expect(lines(h)).toHaveLength(1);
    expect(toOthers(h)).toEqual([]);
  });

  it("says nothing of a person who was approved, added by an admin or a bot", async () => {
    const h = harness();
    await h.send(joined({ via_join_request: true }));
    await h.send(joined({ invite_link: { creates_join_request: true } }));
    await h.send(change(member("left"), member("member"), {}, ADMIN));
    await h.send(change(member("left"), member("member"), {}, BOT_USER));
    await h.send(change(member("left"), member("member"), {}, { id: 1087968824, is_bot: true, first_name: "Group" }));
    await h.send(joined({}, { id: 77, is_bot: true, first_name: "other" }));
    expect(lines(h)).toEqual([]);
    expect(toOthers(h)).toEqual([]);
  });
});

describe("join-check texts", () => {
  const BAD = /https?:|www\.|t\.me|\.com|\bcode|\bqr\b|phone|seed|wallet/i;

  it("carry no link, app or login button and none of the words", async () => {
    const h = harness();
    await h.send(request());
    await h.send(tap(question(h).right));
    await h.send(tap(question(h).right));
    await h.send(request({ id: 502, is_bot: false, first_name: "Z" }));
    await h.clock.advance(240_000);
    await h.send(joined());
    await h.send(tap("j.x.y.z"));
    await h.send(request({ id: 503, is_bot: false, first_name: "Y" }));
    await h.send(tap(question(h).wrong, { id: 503, is_bot: false, first_name: "Y" }));
    // Without the welcome posted in the group, which gives the website and is not the join check's (welcome.test.ts).
    const welcome = (payload: Record<string, any>) => payload.chat_id === GROUP && String(payload.text).startsWith("Welcome, ");
    const texts = h.calls.flatMap((c) => (typeof c.payload.text === "string" && !(c.method === "sendMessage" && welcome(c.payload)) ? [c.payload.text] : []));
    expect(texts.length).toBeGreaterThan(5);
    for (const text of texts) expect(text).not.toMatch(BAD);
    // The one link: this bot's own start link, on the message edited after an approval.
    let approved = false;
    const links: string[] = [];
    for (const { method, payload } of h.calls) {
      approved ||= method === "approveChatJoinRequest";
      // The welcome posted in the group is not the join check's (welcome.test.ts).
      if (method === "sendMessage" && welcome(payload)) continue;
      for (const b of buttons(payload)) {
        const keys = Object.keys(b).sort();
        if (keys.includes("callback_data")) expect(keys).toEqual(["callback_data", "text"]);
        else {
          expect({ method, approved, keys }).toEqual({ method: "editMessageText", approved: true, keys: ["text", "url"] });
          links.push(b.url!);
        }
      }
    }
    expect(links).toEqual([`https://t.me/${BOT_USER.username}?start=welcome`]);
  });

  it("does nothing while no group id is set", async () => {
    const h = harness({ env: { groupId: null } });
    await h.send(request());
    await h.send(joined());
    await h.send(message("hi"));
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(h.of("declineChatJoinRequest")).toEqual([]);
    expect(h.sent().map((p) => p.chat_id)).toEqual([MEMBER.id]);
  });
});
