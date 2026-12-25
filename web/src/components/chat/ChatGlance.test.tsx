import { act, cleanup, render, screen } from "@testing-library/react";
import type { ChatMessageView } from "@telcoinpoker/shared";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatGlance } from "./ChatGlance";

const NOW = Date.parse("2026-12-25T15:00:00.000Z");
const MINUTE = 60_000;
const msg = (ageMs: number, id = 1): ChatMessageView => ({ id, username: "karel", country: "NL", bot: false, text: "Ok", sentAt: new Date(NOW - ageMs).toISOString() });
const bar = (messages: ChatMessageView[], here?: string) => <ChatGlance messages={messages} unread={0} onOpen={() => undefined} here={here} testId="bar" />;
const line = (): string | null => screen.getByTestId("chat-newest").textContent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ChatGlance", () => {
  it("shows a message that is 2 minutes old", () => {
    render(bar([msg(2 * MINUTE)], "3 here"));
    expect(line()).toBe("karel Ok");
  });

  it("shows the label and the count instead of a message that is 20 minutes old", () => {
    render(bar([msg(20 * MINUTE)], "3 here"));
    expect(line()).toBe("Player chat · 3 here");
  });

  it("shows the label alone when the count is not known", () => {
    render(bar([msg(20 * MINUTE)]));
    expect(line()).toBe("Player chat");
  });

  it("shows the label in an empty room", () => {
    render(bar([], "1 here"));
    expect(line()).toBe("Player chat · 1 here");
  });

  it("lets a message age out without a reload, on one timer", () => {
    render(bar([msg(2 * MINUTE)]));
    expect(vi.getTimerCount()).toBe(1);
    act(() => void vi.advanceTimersByTime(8 * MINUTE - 1));
    expect(line()).toBe("karel Ok");
    act(() => void vi.advanceTimersByTime(1));
    expect(line()).toBe("Player chat");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts over for a newer message and drops the timer when it leaves the page", () => {
    const { rerender, unmount } = render(bar([msg(9 * MINUTE)]));
    rerender(bar([msg(9 * MINUTE), msg(0, 2)]));
    act(() => void vi.advanceTimersByTime(2 * MINUTE));
    expect(line()).toBe("karel Ok");
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a press area of at least 44 px on the lobby's bar and the phone table's ticker", () => {
    const css = readFileSync(resolve(process.cwd(), "src/components/chat/Chat.module.css"), "utf8");
    expect(Number(/\n\.dock \.glance \{ height: (\d+)px;/.exec(css)?.[1])).toBeGreaterThanOrEqual(44);
    expect(Number(/\n\.ticker \.glance::after \{[^}]*height: (\d+)px;/.exec(css)?.[1])).toBeGreaterThanOrEqual(44);
  });
});
