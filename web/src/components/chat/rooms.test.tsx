// The table's room beside the Global room on a table page (PLAN 3.11).
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ChatMessageView, ChatView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("../../lib/api", () => ({
  apiRequest: api.request,
  ApiError: class extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));

import { ApiError } from "../../lib/api";
import { ChatGlance } from "./ChatGlance";
import { ChatPanel } from "./ChatPanel";
import { useChatRoom } from "./useChatRoom";

const msg = (id: number, table?: number): ChatMessageView => ({ id, username: "bob", country: "NL", bot: false, text: `m${id}`, sentAt: new Date().toISOString(), ...(table === undefined ? {} : { table }) });
let you: ChatView["you"] = "ok";
const view = (messages: ChatMessageView[], table?: number): ChatView => ({ messages, connected: 1, you, moderator: false, wsUrl: "ws://x/ws/chat", ...(table === undefined ? {} : { table }) });

const sockets: FakeSocket[] = [];
class FakeSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    sockets.push(this);
  }
  close(): void {}
}
const receive = (message: ChatMessageView): void => act(() => sockets.at(-1)?.onmessage?.({ data: JSON.stringify({ type: "message", message }) }));
const settle = (): Promise<void> => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));

let hasRoom = true;
beforeEach(() => {
  localStorage.clear();
  sockets.length = 0;
  hasRoom = true;
  you = "ok";
  vi.stubGlobal("WebSocket", FakeSocket);
  api.request.mockReset();
  api.request.mockImplementation(async (path: string, options?: { body?: { text: string; table?: number } }) => {
    if (options?.body !== undefined) return { data: msg(100, options.body.table) };
    if (path === "/api/chat") return { data: view([msg(1), msg(3)]) };
    if (!hasRoom) throw new (ApiError as unknown as new (s: number, c: string, m: string) => Error)(400, "BAD_REQUEST", "There is no table with that number.");
    return { data: view([msg(2, 3)], 3) };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Page({ seated, table = 3, open = true }: { seated: boolean; table?: number; open?: boolean }) {
  const { chat, shown, unread, tabs, hidden, hide, showAll } = useChatRoom("me", open, { table, seated });
  return (
    <>
      <output data-testid="unread">{unread}</output>
      <ChatGlance messages={shown} unread={0} onOpen={() => undefined} testId="bar" labelGlobal={tabs !== null} />
      <ChatPanel chat={chat} me="me" hidden={hidden} onHide={hide} onShowAll={showAll} returnTo="/table/3" rooms={tabs} />
    </>
  );
}
const texts = (): (string | null)[] => screen.queryAllByTestId("chat-message").map((m) => m.querySelector("p")?.textContent ?? null);
const tab = (name: RegExp) => screen.getByRole("tab", { name });
const input = () => screen.queryByTestId("chat-input") as HTMLInputElement | null;

describe("the two rooms at a table", () => {
  it("opens on Table for a seated player, writes into the room shown, and listens to that table", async () => {
    render(<Page seated />);
    await settle();
    expect(sockets.at(-1)?.url).toBe("ws://x/ws/chat?table=3");
    expect(tab(/^Table/).getAttribute("aria-selected")).toBe("true");
    expect(texts()).toEqual(["m2"]);
    expect(input()?.placeholder).toBe("Message the table");
    fireEvent.change(input()!, { target: { value: "hi" } });
    fireEvent.submit(input()!.closest("form")!);
    await settle();
    expect(api.request).toHaveBeenLastCalledWith("/api/chat", { method: "POST", body: { text: "hi", table: 3 } });

    fireEvent.keyDown(tab(/^Table/), { key: "ArrowRight" });
    expect(tab(/^Global/).getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab(/^Global/));
    expect(texts()).toEqual(["m1", "m3"]);
    expect(input()?.placeholder).toBe("Message everyone");
    fireEvent.change(input()!, { target: { value: "yo" } });
    fireEvent.submit(input()!.closest("form")!);
    await settle();
    expect(api.request).toHaveBeenLastCalledWith("/api/chat", { method: "POST", body: { text: "yo" } });
  });

  it("keeps a send on its way, its refusal and the draft with their room while the other is shown", async () => {
    render(<Page seated />);
    await settle();
    let refuse!: (error: unknown) => void;
    api.request.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    const send = (): boolean => fireEvent.submit(input()!.closest("form")!);
    const posts = (): number => api.request.mock.calls.filter((c) => c[1]?.body !== undefined).length;
    fireEvent.change(input()!, { target: { value: "hi" } });
    send();
    fireEvent.click(tab(/^Global/));
    expect(screen.getByTestId("chat-send").getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(tab(/^Table/));
    expect(screen.getByTestId("chat-send").getAttribute("aria-disabled")).toBe("true");
    send();
    expect(posts()).toBe(1);
    // The refusal comes while the other room is shown: it waits in its own.
    fireEvent.click(tab(/^Global/));
    await act(async () => refuse(new (ApiError as unknown as new (s: number, c: string, m: string) => Error)(429, "RATE_LIMITED", "Wait a moment.")));
    expect(screen.getByTestId("chat-problem").textContent).toBe("");
    fireEvent.click(tab(/^Table/));
    expect(screen.getByTestId("chat-problem").textContent).not.toBe("");
    expect(input()?.value).toBe("hi");
  });

  it("says never to share a key in a long form and in a one-line form for low screens", async () => {
    render(<Page seated />);
    await settle();
    expect(screen.getByText("Never share a key or talk about a live hand.")).toBeTruthy();
    expect(screen.getByText(/never share a key or recovery phrase/)).toBeTruthy();
  });

  it("opens on Global for everybody else, and shows one line instead of the input on Table", async () => {
    render(<Page seated={false} />);
    await settle();
    expect(tab(/^Global/).getAttribute("aria-selected")).toBe("true");
    expect(input()).not.toBeNull();
    fireEvent.click(tab(/^Table/));
    expect(input()).toBeNull();
    expect(screen.getByTestId("chat-closed").textContent).toBe("Take a seat to write to the table.");
    expect(texts()).toEqual(["m2"]);
  });

  it("does not move somebody who is typing when they get a seat, and follows the seat at the next opening", async () => {
    const page = render(<Page seated={false} />);
    await settle();
    input()!.focus();
    fireEvent.change(input()!, { target: { value: "half a senten" } });
    page.rerender(<Page seated />);
    await settle();
    expect(tab(/^Global/).getAttribute("aria-selected")).toBe("true");
    expect(input()?.value).toBe("half a senten");
    expect(document.activeElement).toBe(input());
    page.rerender(<Page seated open={false} />);
    await settle();
    page.rerender(<Page seated />);
    await settle();
    expect(tab(/^Table/).getAttribute("aria-selected")).toBe("true");
  });

  it("stays on Table under an open chat when a held seat runs out, and keeps the draft", async () => {
    const page = render(<Page seated />);
    await settle();
    fireEvent.change(input()!, { target: { value: "gg" } });
    page.rerender(<Page seated={false} />);
    await settle();
    expect(tab(/^Table/).getAttribute("aria-selected")).toBe("true");
    page.rerender(<Page seated />);
    await settle();
    expect(input()?.value).toBe("gg");
  });

  it("keeps one draft for each room and posts it only there", async () => {
    render(<Page seated />);
    await settle();
    const type = (value: string) => fireEvent.change(input()!, { target: { value } });
    type("for the table");
    fireEvent.click(tab(/^Global/));
    expect(input()?.value).toBe("");
    type("for everyone");
    fireEvent.click(tab(/^Table/));
    expect(input()?.value).toBe("for the table");
    fireEvent.submit(input()!.closest("form")!);
    await settle();
    expect(api.request).toHaveBeenLastCalledWith("/api/chat", { method: "POST", body: { text: "for the table", table: 3 } });
    expect(input()?.value).toBe("");
    fireEvent.click(tab(/^Global/));
    expect(input()?.value).toBe("for everyone");
  });

  it.each([
    ["signed-out", "Sign in to write", "/login?next=%2Ftable%2F3"],
    ["no-profile", "Pick a username to write", "/welcome?next=%2Ftable%2F3"],
  ] as const)("gives a %s visitor the same link on Table as on Global", async (standing, name, href) => {
    you = standing;
    render(<Page seated={false} />);
    await settle();
    fireEvent.click(tab(/^Table/));
    expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(href);
  });

  it("keeps the picked tab for the browser", async () => {
    const first = render(<Page seated />);
    await settle();
    fireEvent.click(tab(/^Global/));
    first.unmount();
    render(<Page seated />);
    await settle();
    expect(tab(/^Global/).getAttribute("aria-selected")).toBe("true");
  });

  it("counts what is unread of each room", async () => {
    render(<Page seated />);
    await settle();
    receive(msg(4));
    expect(screen.getByTestId("unread").textContent).toBe("1");
    expect(tab(/^Global/).textContent).toBe("Global1");
    expect(tab(/^Table/).textContent).toBe("Table");
    fireEvent.click(tab(/^Global/));
    expect(screen.getByTestId("unread").textContent).toBe("0");
    receive(msg(5, 3));
    expect(tab(/^Table/).textContent).toBe("Table1");
  });

  it("labels a Global message on the compact line", async () => {
    render(<Page seated />);
    await settle();
    expect(screen.getByTestId("chat-newest").textContent).toBe("Global bob m3");
    receive(msg(4, 3));
    expect(screen.getByTestId("chat-newest").textContent).toBe("bob m4");
  });

  it("has no tabs where the server has no room for the table", async () => {
    hasRoom = false;
    render(<Page seated />);
    await settle();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(texts()).toEqual(["m1", "m3"]);
    expect(sockets.at(-1)?.url).toBe("ws://x/ws/chat");
  });

  it("keeps 50 messages of each room, so a busy one does not push the other out", async () => {
    render(<Page seated />);
    await settle();
    for (let id = 10; id < 70; id++) receive(msg(id));
    expect(texts()).toEqual(["m2"]);
  });

  it("asks only for Global without a table, as the lobby does", async () => {
    renderHook(() => useChatRoom("me", false));
    await settle();
    expect(api.request.mock.calls.map((c) => c[0])).toEqual(["/api/chat"]);
  });
});
