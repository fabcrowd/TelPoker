// Nobody can press Sit before the game channel has accepted their session key: the server would refuse it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const WAIT = "Connecting your session key…";
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const noop = async (): Promise<void> => undefined;
const session: WalletSession = {
  provider: { request: async () => null },
  me: { address: ADDRESS, profile: { bot: false, username: "carol", country: "NL", memberSince: "2026-01-01", showOnLeaderboards: true } },
  meLoaded: true, account: ADDRESS, chainOk: true, wallet: 5n, lobby: 10n ** 21n, decision: "ready",
  sessionKey: `0x${"11".repeat(32)}`, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const send = vi.fn(() => true);
const socket = (authed: boolean): TableSocket => ({
  connected: true, attempts: 0, authed, proving: false, state: tableState(), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn(),
});
const sitButtons = (): HTMLButtonElement[] => screen.getAllByRole("button", { name: "Sit here" }) as HTMLButtonElement[];

beforeEach(() => {
  mocks.session = session;
  send.mockClear();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Sit before the session key is proven", () => {
  it("is disabled, says why, and sends nothing on a press", () => {
    mocks.socket = socket(false);
    render(<TablePage tableId={1} />);
    for (const button of sitButtons()) expect(button.disabled).toBe(true);
    expect(screen.getByText(WAIT)).toBeTruthy();
    fireEvent.click(sitButtons()[0]!);
    expect(screen.queryByTestId("sit-panel")).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it("enables by itself once the channel answers", () => {
    mocks.socket = socket(false);
    const { rerender } = render(<TablePage tableId={1} />);
    mocks.socket = socket(true);
    rerender(<TablePage tableId={1} />);
    for (const button of sitButtons()) expect(button.disabled).toBe(false);
    expect(screen.queryByText(WAIT)).toBeNull();
    fireEvent.click(sitButtons()[0]!);
    expect(screen.getByTestId("sit-panel")).toBeTruthy();
  });

  it("holds the open buy-in sheet too when the key has to be proven again", () => {
    mocks.socket = socket(true);
    const { rerender } = render(<TablePage tableId={1} />);
    fireEvent.click(sitButtons()[0]!);
    mocks.socket = socket(false);
    rerender(<TablePage tableId={1} />);
    const confirm = screen.getByTestId("sit-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(screen.getByTestId("sit-panel").textContent).toContain(WAIT);
    fireEvent.click(confirm);
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves a visitor without a session key on the way to the cashier", () => {
    mocks.session = { ...session, decision: "first-time", sessionKey: null };
    mocks.socket = socket(false);
    render(<TablePage tableId={1} />);
    expect(screen.queryByText(WAIT)).toBeNull();
    expect(screen.getByTestId("session-key-prompt")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sit here" })).toBeNull();
  });
});
