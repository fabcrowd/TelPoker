// A wave of join requests: new ones are declined at once for 30 minutes.
import { describe, expect, it } from "vitest";
import { ADMIN, ADMIN_CHAT, groupChat, harness, inGroup, MEMBER, tap, type Harness } from "./harness";

const person = (id: number) => ({ id, is_bot: false, first_name: `p${id}` });
const request = (id: number) => ({ chat_join_request: { chat: groupChat(), from: person(id), user_chat_id: id, date: 0 } });
const asked = (h: Harness) => h.sent().filter((p) => p.chat_id > 0).map((p) => p.chat_id);
const declined = (h: Harness) => h.of("declineChatJoinRequest").map((p) => p.user_id);
const told = (h: Harness) => h.sent().filter((p) => p.chat_id === ADMIN_CHAT).map((p) => p.text as string);
const many = async (h: Harness, from: number, count: number) => {
  for (let id = from; id < from + count; id++) await h.send(request(id));
};

describe("raid mode", () => {
  it("starts over 15 requests in 60 seconds and ends after 30 minutes, with a line each", async () => {
    const h = harness();
    await many(h, 100, 15);
    expect(told(h)).toEqual([]);
    await many(h, 115, 3);
    expect(asked(h)).toHaveLength(15);
    expect(declined(h)).toEqual([115, 116, 117]);
    expect(told(h)).toHaveLength(1);
    await h.clock.advance(30 * 60_000);
    expect(told(h)).toHaveLength(2);
    await h.send(request(200));
    expect(asked(h)).toContain(200);
  });

  it("counts people, not requests: one person asking 40 times starts none", async () => {
    const h = harness();
    for (let i = 0; i < 40; i++) await h.send(request(100));
    await h.send(request(101));
    expect(told(h)).toEqual([]);
    expect(declined(h)).toEqual([]);
    expect(asked(h)).toContain(101);
  });

  it("does not start over requests spread out", async () => {
    const h = harness();
    for (let id = 100; id < 130; id++) {
      await h.send(request(id));
      await h.clock.advance(5_000);
    }
    expect(asked(h)).toHaveLength(30);
  });

  it("still judges a question that was already asked, and its declines are no strikes", async () => {
    const h = harness();
    await h.send(request(MEMBER.id));
    const data = h.sent()[0]!.reply_markup.inline_keyboard.flat()[0].callback_data as string;
    await many(h, 100, 20);
    await h.send(tap(data));
    expect(h.calls.filter((c) => /JoinRequest$/.test(c.method) && c.payload.user_id === MEMBER.id)).toHaveLength(1);
    await many(h, 100, 1);
    await many(h, 116, 1);
    await many(h, 116, 1);
    await many(h, 116, 1);
    await h.clock.advance(30 * 60_000);
    await h.send(request(116));
    expect(asked(h)).toContain(116);
  });

  it("is switched on and off by an admin with /raid", async () => {
    const h = harness();
    await h.send(inGroup("/raid on", {}, { from: ADMIN }));
    await h.send(request(100));
    expect(declined(h)).toEqual([100]);
    await h.send(inGroup("/raid off", {}, { from: ADMIN }));
    await h.send(request(101));
    expect(asked(h)).toContain(101);
    const lines = told(h).length;
    await h.clock.advance(60 * 60_000);
    expect(told(h)).toHaveLength(lines);
  });

  it("is not switched by a member", async () => {
    const h = harness();
    await h.send(inGroup("/raid on"));
    await h.send(request(100));
    expect(asked(h)).toContain(100);
  });
});
