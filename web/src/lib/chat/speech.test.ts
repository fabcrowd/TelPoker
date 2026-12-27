import { act, cleanup, renderHook } from "@testing-library/react";
import type { ChatMessageView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { badgeText, speechPreview } from "./room";
import { speechMs, SPEECH_MS, useSpeech } from "./useSpeech";

const msg = (id: number, username = "bob"): ChatMessageView => ({ id, username, country: "NL", bot: false, text: `m${id}`, sentAt: "2026-12-22T12:00:00.000Z" });

describe("speechPreview", () => {
  it.each([
    ["gg", "gg"],
    ["nice hand bob", "nice hand bob"],
    ["nice hand bob well played", "nice hand bob well played"],
    ["a".repeat(80), "a".repeat(80)],
    ["a".repeat(200), `${"a".repeat(80)}...`],
    ["\u{1F600}".repeat(90), `${"\u{1F600}".repeat(80)}...`],
    [`${"word ".repeat(15)}tail and more after it`, `${"word ".repeat(15)}tail...`],
  ])("%s", (text, shown) => expect(speechPreview(text)).toBe(shown));
});

it("keeps a longer message up longer, to a limit", () => {
  expect(speechMs("gg")).toBe(SPEECH_MS);
  expect(speechMs("a".repeat(60))).toBeGreaterThan(SPEECH_MS);
  expect(speechMs("a".repeat(500))).toBe(speechMs("a".repeat(80)));
});

it("caps the badge at 99+", () => expect([1, 99, 100].map(badgeText)).toEqual(["1", "99", "99+"]));

it("drops whole words where there is less room, and the comma before the dots", () => {
  expect(speechPreview("nice hand everyone, good luck", 20)).toBe("nice hand everyone...");
  expect(speechPreview("nice hand everyone, good luck", 12)).toBe("nice hand...");
  expect(speechPreview("gg, wp", 12)).toBe("gg, wp");
});

describe("useSpeech", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const start = (messages: ChatMessageView[]) => renderHook(({ list, history = 0 }) => useSpeech(list, true, history), { initialProps: { list: messages } as { list: ChatMessageView[]; history?: number } });

  it("makes no bubble for what a history load brought, and one for what comes after it", () => {
    const { result, rerender } = start([msg(1)]);
    rerender({ list: [msg(1), msg(2)], history: 2 });
    expect(result.current.size).toBe(0);
    rerender({ list: [msg(1), msg(2), msg(3)], history: 2 });
    expect([...result.current.values()].map((m) => m.id)).toEqual([3]);
  });

  it("shows only what comes after the page loaded, one bubble per player, for a few seconds", () => {
    const { result, rerender } = start([msg(1)]);
    expect(result.current.size).toBe(0);
    rerender({ list: [msg(1), msg(2), msg(3, "carol")] });
    expect([...result.current.values()].map((m) => m.id)).toEqual([2, 3]);
    act(() => void vi.advanceTimersByTime(SPEECH_MS - 1));
    rerender({ list: [msg(1), msg(2), msg(3, "carol"), msg(4)] });
    act(() => void vi.advanceTimersByTime(1));
    expect([...result.current.values()].map((m) => m.id)).toEqual([4]);
    act(() => void vi.advanceTimersByTime(SPEECH_MS));
    expect(result.current.size).toBe(0);
  });

  it("drops the bubble of a message that was taken down", () => {
    const { result, rerender } = start([msg(1)]);
    rerender({ list: [msg(1), msg(2)] });
    expect(result.current.size).toBe(1);
    rerender({ list: [msg(1)] });
    expect(result.current.size).toBe(0);
  });
});
