import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ChatEvent, ChatMessageView, ChatView, MyAccount } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api";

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
const gets = (): number => api.request.mock.calls.filter(([, o]) => o === undefined).length;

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
  vi.stubGlobal("WebSocket", FakeSocket);
  FakeSocket.all = [];
  localStorage.clear();
  current = view();
  api.request.mockReset();
  api.request.mockImplementation(async (_path: string, options?: { body: { text: string } }) => {
    if (options !== undefined) return { data: msg(9, "alice", options.body.text) };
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
    expect(api.request).not.toHaveBeenCalledWith("/api/chat", expect.anything());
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
