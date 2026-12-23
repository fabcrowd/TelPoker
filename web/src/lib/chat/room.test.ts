import { CHAT_HISTORY, type ChatMessageView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { parseHidden } from "./hidden";
import { addMessages, unreadCount } from "./room";

const msg = (id: number, username = "bob"): ChatMessageView => ({ id, username, country: "NL", bot: false, text: `m${id}`, sentAt: "2026-12-22T12:00:00.000Z" });

describe("chat room", () => {
  it("keeps messages in order, each once, and only the newest", () => {
    expect(addMessages([msg(1), msg(3)], [msg(2), msg(3)]).map((m) => m.id)).toEqual([1, 2, 3]);
    const many = Array.from({ length: CHAT_HISTORY + 5 }, (_, i) => msg(i + 1));
    expect(addMessages([], many)).toHaveLength(CHAT_HISTORY);
    expect(addMessages([], many)[0]?.id).toBe(6);
  });

  it("counts as unread only what others wrote after the last seen message", () => {
    const list = [msg(1), msg(2), msg(3, "me"), msg(4, "spam"), msg(5)];
    expect(unreadCount(list, 1, "me", new Set(["spam"]))).toBe(2);
    expect(unreadCount(list, 5, "me", new Set())).toBe(0);
  });

  it("reads the hidden players and survives a broken value", () => {
    expect(parseHidden('["a",3,"b"]')).toEqual(["a", "b"]);
    for (const raw of [null, "{", "{}", "7"]) expect(parseHidden(raw)).toEqual([]);
  });
});
