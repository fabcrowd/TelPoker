import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ChatEvent, ChatMessageView, ChatView, MyAccount } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api";
import { HIDDEN_RELOAD_MS, HISTORY_TIMEOUT_MS, useChat } from "../../lib/chat/useChat";
import { useSpeech } from "../../lib/chat/useSpeech";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: api.request }));

import { LobbyChat } from "./LobbyChat";

const msg = (id: number, username = "bob", text = `m${id}`): ChatMessageView => ({ id, username, country: "NL", bot: false, text, sentAt: "2026-12-22T12:00:00.000Z" });
const view = (extra: Partial<ChatView> = {}): ChatView => ({ messages: [msg(1)], connected: 2, you: "ok", moderator: false, wsUrl: "ws://x/ws/chat", ...extra });
const me = { address: "0x1", profile: { username: "alice", country: "NL" } } as unknown as MyAccount;

class FakeSocket {
  static all: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  close(): void {
    this.onclose?.();
  }
  emit(event: ChatEvent): void {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

let current: ChatView | Error;
const settle = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const texts = (): (string | null | undefined)[] => screen.queryAllByTestId("chat-message").map((m) => m.querySelector("p")?.textContent);
const socket = (): FakeSocket => FakeSocket.all.at(-1) as FakeSocket;
type Options = { method?: string; body?: { text: string }; timeoutMs?: number };
const gets = (): number => api.request.mock.calls.filter(([, o]) => (o as Options | undefined)?.method === undefined).length;

const expand = (): void => void fireEvent.click(screen.getByTestId("lobby-chat-open"));
async function open(account: MyAccount | null = me, whole = true): Promise<void> {
  render(<LobbyChat me={account} />);
  await settle();
  if (whole && screen.queryByTestId("lobby-chat-open")) expand();
  if (FakeSocket.all.length === 0) return;
  act(() => socket().onopen?.());
  await settle();
}
async function write(text: string): Promise<void> {
  fireEvent.change(screen.getByTestId("chat-input"), { target: { value: text } });
  fireEvent.click(screen.getByTestId("chat-send"));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  // A minute after the messages were sent, so the bar still shows them.
  vi.setSystemTime("2026-12-22T12:01:00.000Z");
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  localStorage.clear();
  current = view();
  api.request.mockReset();
  api.request.mockImplementation(async (_path: string, options?: Options) => {
    if (options?.method === "POST") return { data: msg(9, "alice", options.body?.text) };
    if (current instanceof Error) throw current;
    return { data: current };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LobbyChat", () => {
  it("always shows the newest message, counts the unread ones, and clears the badge when it opens", async () => {
    await open(me, false);
    expect(screen.getByTestId("chat-newest").textContent).toBe("bob m1");
    expect(screen.queryByTestId("chat-unread")).toBeNull();
    act(() => socket().emit({ type: "message", message: msg(2) }));
    act(() => socket().emit({ type: "message", message: msg(3, "alice", "mine") }));
    expect(screen.getByTestId("chat-newest").textContent).toBe("alice mine");
    expect(screen.getByTestId("chat-unread").textContent).toBe("1");
    expand();
    act(() => socket().emit({ type: "message", message: msg(4) }));
    fireEvent.click(screen.getByTestId("lobby-chat-close"));
    expect(screen.queryByTestId("chat-unread")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("lobby-chat-open"));
  });

  it("says how many are here instead of an old message, and keeps the badge", async () => {
    localStorage.setItem("tp-chat-seen", "0");
    await open(me, false);
    await settle(10 * 60_000);
    expect(screen.getByTestId("chat-newest").textContent).toBe("Player chat · 2 here");
    expect(screen.getByTestId("chat-unread").textContent).toBe("1");
  });

  describe("when the browser blocks storage", () => {
    beforeEach(() => {
      for (const method of ["getItem", "setItem"] as const)
        vi.spyOn(Storage.prototype, method).mockImplementation(() => {
          throw new DOMException("blocked", "SecurityError");
        });
    });
    afterEach(() => void vi.restoreAllMocks());

    it("still counts and clears the unread messages", async () => {
      await open(me, false);
      expect(screen.queryByTestId("chat-unread")).toBeNull();
      act(() => socket().emit({ type: "message", message: msg(2) }));
      expect(screen.getByTestId("chat-unread").textContent).toBe("1");
      expand();
      fireEvent.click(screen.getByTestId("lobby-chat-close"));
      expect(screen.queryByTestId("chat-unread")).toBeNull();
    });

    it("still hides a player for the life of the page and brings everyone back", async () => {
      current = view({ messages: [msg(1), msg(2, "carol")] });
      await open();
      fireEvent.click(screen.getAllByTestId("chat-more")[0] as HTMLElement);
      fireEvent.click(screen.getByRole("button", { name: "Hide bob" }));
      expect(texts()).toEqual(["m2"]);
      fireEvent.click(screen.getByTestId("chat-show-all"));
      expect(texts()).toEqual(["m1", "m2"]);
    });
  });

  it("counts what came since this browser last read the chat, on any page", async () => {
    localStorage.setItem("tp-chat-seen", "1");
    current = view({ messages: [msg(1), msg(2), msg(3)] });
    await open(me, false);
    expect(screen.getByTestId("chat-unread").textContent).toBe("2");
  });

  it("counts the first messages ever for a browser that saw the chat empty, and clears them when another tab reads them", async () => {
    localStorage.setItem("tp-chat-seen", "0");
    await open(me, false);
    expect(screen.getByTestId("chat-unread").textContent).toBe("1");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "tp-chat-seen", newValue: "1" })));
    expect(screen.queryByTestId("chat-unread")).toBeNull();
  });

  it("counts a message that comes while the browser tab is in the background, also with the chat open", async () => {
    await open();
    const state = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    act(() => socket().emit({ type: "message", message: msg(2) }));
    fireEvent.click(screen.getByTestId("lobby-chat-close"));
    expect(screen.getByTestId("chat-unread").textContent).toBe("1");
    state.mockRestore();
  });

  it("shows the history, then what arrives, and the number of connections", async () => {
    await open();
    expect(texts()).toEqual(["m1"]);
    act(() => socket().emit({ type: "message", message: msg(2) }));
    act(() => socket().emit({ type: "connected", count: 5 }));
    expect(texts()).toEqual(["m1", "m2"]);
    expect(screen.getByTestId("chat-connected").textContent).toBe("5 connected");
  });

  it("sends a message once, shows it, and empties the field", async () => {
    await open();
    await write("  gg  ");
    expect(document.activeElement).toBe(screen.getByTestId("chat-input"));
    expect(screen.getByTestId("chat-send").closest('[data-hotkeys="off"]')).not.toBeNull();
    expect(api.request).toHaveBeenCalledWith("/api/chat", { method: "POST", body: { text: "gg" } });
    act(() => socket().emit({ type: "message", message: msg(9, "alice", "gg") }));
    expect(texts()).toEqual(["m1", "gg"]);
    expect((screen.getByTestId("chat-input") as HTMLInputElement).value).toBe("");
  });

  it("keeps the text and says why when a message is refused, by the page or by the server", async () => {
    await open();
    await write("see https://x.io");
    expect(screen.getByTestId("chat-problem").textContent).toBe("Links are not allowed in the chat.");
    expect(api.request).not.toHaveBeenCalledWith("/api/chat", expect.objectContaining({ method: "POST" }));
    api.request.mockRejectedValueOnce(new ApiError("RATE_LIMITED", "Too fast.", 429));
    await write("hello");
    expect(screen.getByTestId("chat-problem").textContent).toBe("Too fast.");
    expect((screen.getByTestId("chat-input") as HTMLInputElement).value).toBe("hello");
  });

  it("takes removed messages away, also when the history that still holds them arrives later", async () => {
    current = view({ messages: [msg(1), msg(2)] });
    render(<LobbyChat me={me} />);
    await settle();
    expand();
    act(() => socket().onopen?.());
    act(() => socket().emit({ type: "removed", ids: [2] }));
    await settle();
    expect(texts()).toEqual(["m1"]);
  });

  it("keeps a message that arrives while the history loads", async () => {
    render(<LobbyChat me={me} />);
    await settle();
    expand();
    act(() => socket().onopen?.());
    act(() => socket().emit({ type: "message", message: msg(2) }));
    await settle();
    expect(texts()).toEqual(["m1", "m2"]);
  });

  it("reconnects after a drop, and the server's list replaces the old one", async () => {
    await open();
    act(() => socket().onclose?.());
    expect(screen.getByText(/Connecting to the chat/)).toBeTruthy();
    current = view({ messages: [msg(4)] });
    await settle(1000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(texts()).toEqual(["m4"]);
  });

  it("waits longer each time a full server opens the channel and closes it at once", async () => {
    await open();
    act(() => socket().onclose?.());
    await settle(1000);
    act(() => socket().onopen?.());
    act(() => socket().onclose?.());
    await settle(1000);
    expect(FakeSocket.all).toHaveLength(2);
    await settle(1000);
    expect(FakeSocket.all).toHaveLength(3);
  });

  it("shows nothing and stops asking on a server without a chat", async () => {
    current = new ApiError("NOT_FOUND", "Not found.", 404);
    await open();
    await settle(60_000);
    expect(screen.queryByTestId("lobby-chat")).toBeNull();
    expect(gets()).toBe(1);
  });

  it.each([
    ["signed-out", "Sign in to write", "/login?next=%2F"],
    ["no-profile", "Pick a username to write", "/welcome?next=%2F"],
  ] as const)("offers a %s visitor the way in", async (you, label, href) => {
    current = view({ you });
    await open(null);
    expect(screen.queryByTestId("chat-input")).toBeNull();
    expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe(href);
  });

  it("hides a player in this browser and brings everyone back", async () => {
    current = view({ messages: [msg(1), msg(2, "carol")] });
    await open();
    fireEvent.click(screen.getAllByTestId("chat-more")[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Hide bob" }));
    expect(texts()).toEqual(["m2"]);
    expect(localStorage.getItem("tp-chat-hidden")).toBe('["bob"]');
    fireEvent.click(screen.getByTestId("chat-show-all"));
    expect(texts()).toEqual(["m1", "m2"]);
  });

  it("gives the moderation buttons to a moderator only, and drops what was removed", async () => {
    await open();
    fireEvent.click(screen.getByTestId("chat-more"));
    expect(screen.queryByTestId("chat-remove")).toBeNull();
    cleanup();
    FakeSocket.all = [];
    current = view({ moderator: true });
    await open();
    fireEvent.click(screen.getByTestId("chat-more"));
    api.request.mockResolvedValueOnce({ data: { ids: [1] } });
    fireEvent.click(screen.getByTestId("chat-remove"));
    await settle();
    expect(api.request).toHaveBeenLastCalledWith("/api/chat/moderate", { method: "POST", body: { id: 1, action: "remove" } });
    expect(texts()).toEqual([]);
  });
});

describe("a chat connection that died without saying so", () => {
  const online = (): void => void act(() => void window.dispatchEvent(new Event("online")));
  const turn = (to: DocumentVisibilityState): void => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(to);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
  };
  afterEach(() => void vi.restoreAllMocks());

  it("loads the history and opens a new socket when the network returns", async () => {
    await open();
    const first = socket();
    const closed = vi.spyOn(first, "close");
    const before = gets();
    current = view({ messages: [msg(1), msg(2)] });
    online();
    await settle();
    expect(gets()).toBe(before + 1);
    expect(FakeSocket.all).toHaveLength(2);
    expect(closed).toHaveBeenCalled();
    expect(screen.queryByText(/Connecting to the chat/)).toBeNull();
    act(() => socket().onopen?.());
    await settle();
    act(() => socket().emit({ type: "message", message: msg(3) }));
    act(() => first.emit({ type: "message", message: msg(8) }));
    expect(texts()).toEqual(["m1", "m2", "m3"]);
    await settle(60_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("does the same when the page comes back after a long time hidden, and nothing after a short one", async () => {
    await open();
    const before = gets();
    turn("hidden");
    await settle(5_000);
    turn("visible");
    await settle();
    expect([gets(), FakeSocket.all.length]).toEqual([before, 1]);
    turn("hidden");
    await settle(HIDDEN_RELOAD_MS + 1_000);
    turn("visible");
    await settle();
    expect([gets(), FakeSocket.all.length]).toEqual([before + 1, 2]);
  });

  it("opens one socket when a second reason to reload comes while the history is on its way", async () => {
    await open();
    online();
    online();
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("does not try a second time on the timer of an earlier loss", async () => {
    await open();
    act(() => socket().onclose?.());
    online();
    await settle(60_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("leaves the unread count where it was", async () => {
    current = view({ messages: [msg(1)] });
    await open(me, false);
    act(() => socket().emit({ type: "message", message: msg(2) }));
    current = view({ messages: [msg(1), msg(2)] });
    online();
    await settle();
    expect(FakeSocket.all).toHaveLength(2);
    expect(screen.getByTestId("chat-unread").textContent).toBe("1");
  });

  /** A history request on a dead connection: nothing ends it but the caller's own limit. */
  const stall = (): void =>
    void api.request.mockImplementationOnce(
      (_path: string, options?: Options) =>
        new Promise((_, reject) => {
          if (options?.timeoutMs !== undefined) setTimeout(() => reject(new ApiError("NETWORK", "Timed out.", 0)), options.timeoutMs);
        }),
    );
  async function room(): Promise<{ current: ReturnType<typeof useChat> }> {
    const { result } = renderHook(() => useChat(null));
    await settle();
    act(() => socket().onopen?.());
    await settle();
    return result;
  }

  it.each([
    ["never answers", stall, HISTORY_TIMEOUT_MS],
    ["is rejected", (): void => void api.request.mockRejectedValueOnce(new ApiError("NETWORK", "Offline.", 0)), 0],
  ] as const)("shows the loss and tries again on one timer when a reload's history %s", async (_name, fail, wait) => {
    const chat = await room();
    fail();
    online();
    await settle(wait);
    expect(chat.current.live).toBe(false);
    expect(vi.getTimerCount()).toBe(1);
    const before = gets();
    await settle(1000);
    expect(gets()).toBe(before + 1);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("limits the first history load too", async () => {
    stall();
    renderHook(() => useChat(null));
    await settle(HISTORY_TIMEOUT_MS + 1000);
    expect(gets()).toBe(2);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("keeps the old socket until the history is in, and shows what it brought once", async () => {
    await open();
    const first = socket();
    const closed = vi.spyOn(first, "close");
    let answer: (value: { data: ChatView }) => void = () => undefined;
    api.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    online();
    act(() => first.emit({ type: "message", message: msg(2) }));
    expect(texts()).toEqual(["m1", "m2"]);
    expect(closed).not.toHaveBeenCalled();
    await act(async () => answer({ data: view({ messages: [msg(1), msg(2)] }) }));
    expect(closed).toHaveBeenCalled();
    expect(FakeSocket.all).toHaveLength(2);
    expect(texts()).toEqual(["m1", "m2"]);
  });

  it("opens one socket when the old one is lost while the history is on its way", async () => {
    await open();
    let answer: (value: { data: ChatView }) => void = () => undefined;
    api.request.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    online();
    act(() => socket().onclose?.());
    await act(async () => answer({ data: view() }));
    await settle(60_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("stops listening when the chat leaves the page", async () => {
    const removed = vi.spyOn(window, "removeEventListener");
    await open();
    cleanup();
    expect(removed).toHaveBeenCalledWith("online", expect.any(Function));
    const before = gets();
    turn("hidden");
    await settle(HIDDEN_RELOAD_MS + 1_000);
    turn("visible");
    online();
    await settle();
    expect(gets()).toBe(before);
  });

  it("makes no speech bubble for what a reload brought, only for what arrives live", async () => {
    const { result } = renderHook(() => {
      const chat = useChat(null);
      return useSpeech(chat.messages, chat.phase === "on", chat.historyTop);
    });
    await settle();
    act(() => socket().onopen?.());
    await settle();
    expect(result.current.size).toBe(0);
    current = view({ messages: [msg(1), msg(2)] });
    act(() => socket().onclose?.());
    await settle(1000);
    expect(gets()).toBe(3);
    expect(result.current.size).toBe(0);
    act(() => socket().emit({ type: "message", message: msg(3, "carol") }));
    expect([...result.current.values()].map((m) => m.id)).toEqual([3]);
  });
});
