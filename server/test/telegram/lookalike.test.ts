// Names that pass for an admin, this bot or staff: the admins are told once, and nothing is done to the person.
import { describe, expect, it } from "vitest";
import { ADMIN_CHAT, groupChat, harness, type Harness } from "./harness";

const person = (first_name: string, id = 700, last_name?: string) => ({ id, is_bot: false, first_name, ...(last_name ? { last_name } : {}) });
const request = (user: ReturnType<typeof person>) => ({ chat_join_request: { chat: groupChat(), from: user, user_chat_id: user.id, date: 0 } });
const joined = (user: object) => ({
  chat_member: { chat: groupChat(), from: user, date: 0, via_join_request: true, old_chat_member: { status: "left", user }, new_chat_member: { status: "member", user } },
});
const told = (h: Harness) => h.sent().filter((p) => p.chat_id === ADMIN_CHAT).map((p) => p.text as string);
const STAFF = [{ status: "creator", user: { id: 1, is_bot: false, first_name: "Ada", last_name: "Lovelace" } }];
const staffed = () => harness({ answer: (method) => (method === "getChatAdministrators" ? { ok: true, result: STAFF } : undefined) });

describe("look-alike names", () => {
  it.each([
    ["an admin's name", person("Ada", 700, "Lovelace")],
    ["an admin's name in other letters", person("Аdа", 700, "L0velace")],
    ["this bot's name", person("Helper")],
    ["support", person("Telcoin Support")],
    ["admin", person("Poker | ADMIN")],
    ["moderator", person("mоderator")],
  ])("tells the admins once of %s, and leaves the person", async (_what, user) => {
    const h = staffed();
    await h.send(request(user));
    await h.send(joined(user));
    expect(told(h)).toHaveLength(1);
    expect(told(h)[0]).toContain(`(${user.id})`);
    expect(["declineChatJoinRequest", "banChatMember"].flatMap((m) => h.of(m))).toEqual([]);
  });

  it("tells of a person who was added without a request", async () => {
    const h = staffed();
    await h.send(joined(person("Support")));
    expect(told(h)).toHaveLength(1);
  });

  it.each([person("Mia"), person("Ada"), person("Badminton Fan"), person("Admiral")])("says nothing of $first_name", async (user) => {
    const h = staffed();
    await h.send(request(user));
    expect(told(h)).toEqual([]);
  });
});
