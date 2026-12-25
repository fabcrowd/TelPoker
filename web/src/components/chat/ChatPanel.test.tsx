import { cleanup, render, screen } from "@testing-library/react";
import type { ChatMessageView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "../../lib/chat/useChat";

// The page takes the visitor's locale and time zone; here both are pinned.
vi.mock("../../lib/chat/days", async (original) => {
  const days = await original<typeof import("../../lib/chat/days")>();
  const zone = { locale: "en-US", timeZone: "UTC" };
  return {
    dayKey: (sentAt: string) => days.dayKey(sentAt, zone),
    dayLabel: (sentAt: string, now: number) => days.dayLabel(sentAt, now, zone),
    fullTime: (sentAt: string) => days.fullTime(sentAt, zone),
  };
});

import { ChatPanel } from "./ChatPanel";

const msg = (id: number, sentAt: string): ChatMessageView => ({ id, username: "bob", country: "NL", bot: false, text: `m${id}`, sentAt });
const chat = (messages: ChatMessageView[]): Chat => ({
  phase: "on", live: true, messages, historyTop: 0, connected: 1, you: "signed-out", moderator: false,
  send: async () => null, moderate: async () => null,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime("2026-12-25T15:00:00.000Z");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ChatPanel days", () => {
  it("puts one separator before the first message of each day", () => {
    const messages = [msg(1, "2026-12-23T22:00:00.000Z"), msg(2, "2026-12-24T22:44:00.000Z"), msg(3, "2026-12-24T23:00:00.000Z"), msg(4, "2026-12-25T14:37:00.000Z")];
    render(<ChatPanel chat={chat(messages)} me={null} hidden={new Set()} onHide={() => undefined} onShowAll={() => undefined} returnTo="/" />);
    const rows = [...screen.getByTestId("chat-list").children].map((row) => (row.getAttribute("role") === "separator" ? row.getAttribute("aria-label") : row.querySelector("p")?.textContent));
    expect(rows).toEqual(["Dec 23", "m1", "Yesterday", "m2", "m3", "Today", "m4"]);
    expect(screen.getAllByTestId("chat-message")).toHaveLength(4);
    const time = screen.getAllByTestId("chat-message")[0]?.querySelector("time");
    expect(time?.getAttribute("datetime")).toBe("2026-12-23T22:00:00.000Z");
    expect(time?.getAttribute("title")).toMatch(/^Wednesday, December 23, 2026/);
  });
});
