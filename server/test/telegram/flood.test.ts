// The flood mute looks at the person's status first, once, at the message that starts the flood.
import { describe, expect, it } from "vitest";
import { GROUP, harness, inGroup, MEMBER, type Harness } from "./harness";

const flooded = async (status: Record<string, unknown> | "unreadable") => {
  const h = harness({
    answer: (method) => {
      if (method !== "getChatMember") return undefined;
      return status === "unreadable" ? { ok: false, error_code: 400, description: "x" } : { ok: true, result: { user: MEMBER, ...status } };
    },
  });
  for (let i = 0; i < 20; i++) await h.send(inGroup("hi"));
  return h;
};
const notices = (h: Harness) => h.sent().filter((p) => p.chat_id === GROUP);
const muted = (until: number) => ({ status: "restricted", is_member: true, can_send_messages: false, until_date: until });

describe("a flood", () => {
  it("reads the status once and mutes a member", async () => {
    const h = await flooded({ status: "member" });
    expect(h.of("getChatMember")).toHaveLength(1);
    expect(h.of("restrictChatMember")).toEqual([expect.objectContaining({ user_id: MEMBER.id, until_date: Math.floor(h.clock.time / 1000) + 600 })]);
    expect(notices(h)).toHaveLength(1);
  });

  it.each([
    ["banned", { status: "kicked" }],
    ["gone", { status: "left" }],
    ["gone while muted", { status: "restricted", is_member: false, can_send_messages: true, until_date: 0 }],
    ["muted for ever", muted(0)],
    ["muted for longer", muted(4_000_000_000)],
    ["unreadable", "unreadable" as const],
  ])("mutes nobody who is %s, and posts no notice", async (_what, status) => {
    const h = await flooded(status);
    expect(h.of("getChatMember")).toHaveLength(1);
    expect(h.of("restrictChatMember")).toEqual([]);
    expect(notices(h)).toEqual([]);
  });
});
