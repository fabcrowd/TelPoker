import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ChatMessageView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat } from "../../lib/chat/useChat";
import { CONFIG, tableState } from "../../lib/table/fixtures";

const mocks = vi.hoisted(() => ({ chat: null as unknown, session: null as unknown, socket: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));
vi.mock("../../lib/chat/useChat", () => ({ useChat: () => mocks.chat }));

import { TablePage } from "./TablePage";

const msg = (id: number): ChatMessageView => ({ id, username: "bob", country: "NL", bot: false, text: `m${id}`, sentAt: "2026-12-22T12:00:00.000Z" });
const chat = (ids: number[], phase: Chat["phase"] = "on"): Chat => ({ phase, live: true, messages: ids.map(msg), historyTop: 0, connected: 2, you: "signed-out", moderator: false, send: async () => null, moderate: async () => null });
const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(100)));

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = { provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null, sessionKey: null, chain: null, error: null, networkName: "Adiri", wallets: [] };
  mocks.socket = { connected: true, attempts: 0, authed: false, proving: false, state: tableState(), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: () => true, reconnect: () => undefined };
  mocks.chat = chat([1]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the chat at a table", () => {
  it("marks messages that came while the tab was closed, and clears the mark when it opens", async () => {
    const page = render(<TablePage tableId={1} />);
    await settle();
    expect(screen.queryByTestId("chat-unread")).toBeNull();
    expect(screen.getByTestId("chat-dock").textContent).toContain("bob m1");
    mocks.chat = chat([1, 2, 3]);
    page.rerender(<TablePage tableId={1} />);
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    await settle();
    expect(screen.getByTestId("open-chat").getAttribute("aria-label")).toBe("Chat, 2 unread");
    expect(screen.getAllByTestId("chat-unread").map((b) => b.textContent)).toEqual(["2", "2"]);

    fireEvent.click(screen.getByTestId("open-chat"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    expect(screen.getByTestId("drawer-panel-chat").hidden).toBe(false);
    expect(screen.queryByTestId("chat-dock")).toBeNull();
    expect(screen.queryByTestId("chat-unread")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in to write" }).getAttribute("href")).toBe("/login?next=%2Ftable%2F1");

    fireEvent.click(screen.getByTestId("open-chat"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("false");
  });

  it("clears the badge when the pointer goes over the panel on the felt", async () => {
    const page = render(<TablePage tableId={1} />);
    await settle();
    mocks.chat = chat([1, 2]);
    page.rerender(<TablePage tableId={1} />);
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    await settle();
    expect(screen.getAllByTestId("chat-unread")).toHaveLength(2);
    fireEvent.pointerEnter(screen.getByTestId("chat-dock"));
    expect(screen.queryByTestId("chat-unread")).toBeNull();
  });

  it("puts a bubble at the seat of a player who writes, and not at a seat of someone else", async () => {
    const seated = tableState().seats[0]!;
    const page = render(<TablePage tableId={1} />);
    await settle();
    mocks.chat = { ...chat([1]), messages: [msg(1), { ...msg(2), username: seated.username, text: "nice hand well played" }, { ...msg(3), username: "not_seated" }] };
    page.rerender(<TablePage tableId={1} />);
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    await settle();
    expect(document.querySelectorAll('[data-testid$="-speech"]')).toHaveLength(1);
    fireEvent.click(screen.getByTestId(`seat-${seated.seat}-speech`));
    expect(screen.getByTestId(`seat-${seated.seat}-speech`).textContent).toBe("nice hand well played");
    await settle();
    expect(screen.getByTestId("drawer-panel-chat").hidden).toBe(false);
  });

  it("makes no bubble for what a history load brought, and one for what comes live after it", async () => {
    const seated = tableState().seats[0]!;
    const said = (id: number): ChatMessageView => ({ ...msg(id), username: seated.username });
    const page = render(<TablePage tableId={1} />);
    await settle();
    mocks.chat = { ...chat([]), messages: [msg(1), said(2)], historyTop: 2 };
    page.rerender(<TablePage tableId={1} />);
    await settle();
    expect(document.querySelectorAll('[data-testid$="-speech"]')).toHaveLength(0);
    mocks.chat = { ...chat([]), messages: [msg(1), said(2), said(3)], historyTop: 2 };
    page.rerender(<TablePage tableId={1} />);
    await settle();
    expect(screen.getByTestId(`seat-${seated.seat}-speech`).textContent).toBe("m3");
  });

  it("shows the chat alone, and the menu without it, one at a time, keeping the draft", async () => {
    mocks.chat = { ...chat([1]), you: "ok", table: 1 };
    render(<TablePage tableId={1} />);
    await settle();
    const drawer = screen.getByTestId("table-drawer");
    const press = async (testId: string): Promise<void> => {
      fireEvent.click(screen.getByTestId(testId));
      await settle();
    };
    await press("open-chat");
    expect(drawer.getAttribute("aria-label")).toBe("Chat");
    expect(screen.queryByRole("tablist", { name: "Table drawer" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("chat-input"));
    fireEvent.click(screen.getByTestId("chat-room-global"));
    fireEvent.change(screen.getByTestId("chat-input"), { target: { value: "half a line" } });

    await press("toggle-drawer");
    expect(drawer.dataset.open).toBe("true");
    expect(screen.getByRole("tablist", { name: "Table drawer" })).toBeTruthy();
    expect(screen.queryByTestId("drawer-tab-chat")).toBeNull();
    expect(screen.getByTestId("drawer-panel-chat").hidden).toBe(true);

    await press("open-chat");
    expect((screen.getByTestId("chat-input") as HTMLInputElement).value).toBe("half a line");
    screen.getByTestId("open-chat").focus();
    fireEvent.keyDown(screen.getByTestId("chat-input"), { key: "Escape" });
    await settle();
    expect(drawer.dataset.open).toBe("false");
    expect(document.activeElement).toBe(screen.getByTestId("open-chat"));
  });

  it.each(["off", "loading"] as const)("has no tab, no button and no panel while the chat is %s", async (phase) => {
    mocks.chat = chat([], phase);
    render(<TablePage tableId={1} />);
    await settle();
    expect(screen.queryByTestId("drawer-tab-chat")).toBeNull();
    expect(screen.queryByTestId("open-chat")).toBeNull();
    expect(screen.queryByTestId("chat-dock")).toBeNull();
  });
});
