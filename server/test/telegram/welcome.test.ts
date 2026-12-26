// The welcome in the group when somebody becomes a member: once per join, and never a flood of them.
import { describe, expect, it } from "vitest";
import { ADMIN, BOT_USER, buttons, GROUP, groupChat, harness, MEMBER, OTHER_GROUP, tap, WEB, type Harness, type Options } from "./harness";

const member = (status: string, user: object, extra: object = {}) => ({ status, user, ...extra });
// As after an approval, so that the join check has nothing to say about it.
const change = (before: object, after: object, from: object = MEMBER, chat: object = groupChat()) => ({ chat_member: { chat, from, date: 0, old_chat_member: before, new_chat_member: after, via_join_request: true } });
const joined = (user: object = MEMBER, from: object = user) => change(member("left", user), member("member", user), from);
const person = (id: number) => ({ id, is_bot: false, first_name: `p${id}` });
const posts = (h: Harness) => h.sent().filter((p) => p.chat_id === GROUP);
const PURPOSE = "This is the group for TelcoinPoker, free no-limit hold'em on a test network. Come here to find players for a table, get help, report problems and share ideas.";
const TEXT = (who: string) => `Welcome, ${who}!\n${PURPOSE}\nPlay at ${WEB}\nTest chips have no value. Admins never message a person first.`;
const MIA = `<a href="tg://user?id=${MEMBER.id}">Mia</a>`;

describe("the group's welcome", () => {
  it("is posted when somebody joins, once, with its two buttons on one row", async () => {
    const h = harness();
    await h.send(joined());
    expect(posts(h)).toHaveLength(1);
    const post = posts(h)[0]!;
    expect(post.text).toBe(TEXT(MIA));
    expect(post.parse_mode).toBe("HTML");
    expect(post.link_preview_options).toEqual({ is_disabled: true });
    expect(post.reply_markup.inline_keyboard).toHaveLength(1);
    expect(buttons(post)).toEqual([{ text: "How to play", callback_data: "p:welcome" }, { text: "Play now", url: `${WEB}/` }]);
    await h.clock.advance(60 * 60_000);
    expect(h.of("deleteMessage")).toEqual([]);
  });

  it("greets a person an admin added, by @username", async () => {
    const h = harness();
    await h.send(joined({ ...MEMBER, username: "mia_k" }, ADMIN));
    expect(posts(h).map((p) => p.text)).toEqual([TEXT("@mia_k")]);
  });

  it("cleans and escapes a hostile first name", async () => {
    const h = harness();
    await h.send(joined({ ...MEMBER, first_name: "<a href=\"https://evil.example\">x</a>" }));
    expect(posts(h)[0]!.text).toBe(TEXT(`<a href="tg://user?id=${MEMBER.id}">a href https evil example x a</a>`));
  });

  it.each([
    ["a bot", joined({ id: 77, is_bot: true, first_name: "b" })],
    ["the bot itself", joined(BOT_USER)],
    ["a mute", change(member("member", MEMBER), member("restricted", MEMBER, { is_member: true }), ADMIN)],
    ["a promotion", change(member("member", MEMBER), member("administrator", MEMBER), ADMIN)],
    ["a mute being lifted", change(member("restricted", MEMBER, { is_member: true }), member("member", MEMBER), ADMIN)],
    ["a person who leaves", change(member("member", MEMBER), member("left", MEMBER))],
    ["a restriction of somebody outside", change(member("left", MEMBER), member("restricted", MEMBER, { is_member: false }), ADMIN)],
    ["another group", change(member("left", MEMBER), member("member", MEMBER), MEMBER, groupChat(OTHER_GROUP))],
    ["a request that is not yet approved", { chat_join_request: { chat: groupChat(), from: MEMBER, user_chat_id: MEMBER.id, date: 0 } }],
  ])("is not posted for %s", async (_what, update) => {
    const h = harness();
    await h.send(update);
    expect(posts(h)).toEqual([]);
  });

  it("posts at most one a minute, and keeps only the newest", async () => {
    const h = harness();
    await h.send(joined(person(1)));
    await h.clock.advance(59_999);
    await h.send(joined(person(2)));
    expect(posts(h)).toHaveLength(1);
    await h.clock.advance(1);
    await h.send(joined(person(3)));
    expect(posts(h)).toHaveLength(2);
    expect(h.of("deleteMessage")).toEqual([{ chat_id: GROUP, message_id: 7001 }]);
    expect(h.methods().filter((m) => m !== "getChatAdministrators")).toEqual(["sendMessage", "sendMessage", "deleteMessage"]);
  });

  it("counts against the group's cap for a minute", async () => {
    const h = harness();
    for (let id = 2000; id < 2010; id++) await h.send(tap("m", person(id), groupChat()));
    const before = posts(h).length;
    await h.send(joined());
    expect(posts(h)).toHaveLength(before);
  });

  it("drops a welcome that could not be sent", async () => {
    let fail = true;
    const h = harness({ answer: (method) => (method === "sendMessage" && fail ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined) });
    await h.send(joined(person(1)));
    fail = false;
    await h.clock.advance(60 * 60_000);
    expect(posts(h)).toHaveLength(1);
    expect(h.lines).toHaveLength(1);
  });

  it("tries a failed delete again when the next welcome is posted", async () => {
    let fail = true;
    const answer: Options["answer"] = (method) => (method === "deleteMessage" && fail ? { ok: false, error_code: 429, description: "Too Many Requests" } : undefined);
    const h = harness({ answer });
    for (const id of [1, 2]) {
      await h.send(joined(person(id)));
      await h.clock.advance(60_000);
    }
    fail = false;
    await h.send(joined(person(3)));
    expect(h.of("deleteMessage").map((p) => p.message_id)).toEqual([7001, 7001, 7002]);
  });

  it("never deletes a newer welcome when an older send resolves late", async () => {
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let sends = 0;
    // The first send gets the lower id from Telegram and answers after the second one.
    const h = harness({
      during: async (method) => {
        if (method === "sendMessage" && ++sends === 1) await gate;
      },
      answer: (method, payload) => (method === "sendMessage" ? { ok: true, result: { message_id: String(payload.text).includes("p1") ? 8001 : 8002 } } : undefined),
    });
    await h.push(joined(person(1)));
    await h.clock.advance(60_000);
    await h.push(joined(person(2)));
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await h.settle();
    expect(h.of("deleteMessage").map((p) => p.message_id)).toEqual([8001]);
  });

  it("gives the steps by DM to a person who taps How to play", async () => {
    const h = harness();
    await h.send(tap("p:welcome", MEMBER, groupChat()));
    expect(h.sent().find((p) => p.chat_id === MEMBER.id)!.text).toContain("<b>Welcome to TelcoinPoker</b>");
    const closed = harness({ answer: (method, payload) => (method === "sendMessage" && payload.chat_id > 0 ? { ok: false, error_code: 403, description: "Forbidden" } : undefined) });
    await closed.send(tap("p:welcome", MEMBER, groupChat()));
    expect(closed.of("answerCallbackQuery")[0]!.url).toBe(`https://t.me/${BOT_USER.username}?start=welcome`);
  });
});
