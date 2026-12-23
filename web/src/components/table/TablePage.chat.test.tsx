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
const chat = (ids: number[], phase: Chat["phase"] = "on"): Chat => ({ phase, live: true, messages: ids.map(msg), connected: 2, you: "signed-out", moderator: false, send: async () => null, moderate: async () => null });
const settle = (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(100)));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = { provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: null, sessionKey: null, chain: null, error: null, networkName: "Adiri", wallets: [] };
  mocks.socket = { connected: true, attempts: 0, authed: false, state: tableState(), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: () => true, reconnect: () => undefined };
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
    mocks.chat = chat([1, 2, 3]);
    page.rerender(<TablePage tableId={1} />);
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    await settle();
    expect(screen.getByTestId("open-chat").getAttribute("aria-label")).toBe("Chat, 2 unread");

    fireEvent.click(screen.getByTestId("open-chat"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    expect(screen.getByTestId("drawer-panel-chat").hidden).toBe(false);
    expect(screen.queryByTestId("chat-unread")).toBeNull();
    expect(screen.getByRole("link", { name: "Sign in to write" }).getAttribute("href")).toBe("/login?next=%2Ftable%2F1");

    fireEvent.click(screen.getByTestId("open-chat"));
    await settle();
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("false");
  });

  it("has no tab and no button when the server has no chat", async () => {
    mocks.chat = chat([], "off");
    render(<TablePage tableId={1} />);
    await settle();
    expect(screen.queryByTestId("drawer-tab-chat")).toBeNull();
    expect(screen.queryByTestId("open-chat")).toBeNull();
  });
});
