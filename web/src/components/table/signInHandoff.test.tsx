import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leavePage } from "../../lib/leavePage";
import { CONFIG } from "../../lib/table/fixtures";
import type { WalletSession } from "../../lib/table/useWalletSession";
import { resolveWallet } from "../../lib/wallet";
import { WALLET_PENDING_TEXT } from "../../lib/walletWait";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/leavePage", () => ({ leavePage: vi.fn() }));
vi.mock("../../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const provider = { request: async () => null };
const noop = async (): Promise<void> => undefined;
const base: WalletSession = {
  provider: null,
  me: null,
  account: null, chainOk: false, wallet: null, lobby: null, decision: null, sessionKey: null,
  meLoaded: true, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [],
  chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  mocks.socket = { connected: true, authed: false, proving: false, state: null, hole: null, result: null, notice: null, noticeCode: null, send: vi.fn(), reconnect: vi.fn() };
  vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (): HTMLButtonElement => screen.getByTestId("connect-button") as HTMLButtonElement;

async function open(over: Partial<WalletSession>, meKnown = true): Promise<void> {
  mocks.session = { ...base, ...over };
  render(
    <StrictMode>
      <TablePage tableId={1} meKnown={meKnown} />
    </StrictMode>,
  );
  await wait(100);
}

describe("the table page's sign-in button", () => {
  it("is a link to this table in MetaMask on a phone without a wallet", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile");
    window.history.replaceState(null, "", "/table/1");
    const signIn = vi.fn(noop);
    await open({ signIn });
    expect(button().tagName).toBe("A");
    expect(button().getAttribute("href")).toBe("https://metamask.app.link/dapp/localhost:3000/table/1?signin=metamask");
    fireEvent.click(button());
    await wait(10);
    expect(leavePage).not.toHaveBeenCalled();
    expect(screen.getByText("Opening MetaMask…")).toBeTruthy();
    expect(signIn).not.toHaveBeenCalled();
  });

  it("shows an open wallet request again on the next press of Switch network", async () => {
    const switchChain = vi.fn(noop);
    const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as never;
    await open({ provider, me, error: WALLET_PENDING_TEXT, switchChain });
    await wait(10_000);
    expect(screen.queryByText(WALLET_PENDING_TEXT)).toBeNull();
    fireEvent.click(screen.getByTestId("switch-network"));
    await wait(10);
    expect(screen.getByText(WALLET_PENDING_TEXT)).toBeTruthy();
  });

  it("opens the MetaMask download page on a desktop without a wallet", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null);
    await open({});
    fireEvent.click(button());
    await wait(10);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Open the MetaMask download page" })).toBeTruthy();
  });

  it("shows the same refusal again on the next press, after the first notice has faded", async () => {
    await open({ provider, error: WALLET_PENDING_TEXT });
    await wait(10_000);
    expect(screen.queryByText(WALLET_PENDING_TEXT)).toBeNull();
    fireEvent.click(button());
    await wait(10);
    expect(screen.getByText(WALLET_PENDING_TEXT)).toBeTruthy();
  });

  it("signs in on a tap when a wallet came too late to change the link", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile");
    const signIn = vi.fn(noop);
    await open({ signIn });
    await wait(4_000);
    const page = window as unknown as { ethereum?: unknown };
    page.ethereum = provider;
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    expect(fireEvent.click(button())).toBe(false);
    await wait(10);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(leavePage).not.toHaveBeenCalled();
    delete page.ethereum;
  });

  it("asks a signed-in visitor nothing and removes the marker", async () => {
    window.history.replaceState(null, "", "/table/1?signin=metamask");
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    const signIn = vi.fn(noop);
    const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as never;
    await open({ provider, me, signIn });
    await wait(5_000);
    expect(signIn).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("asks nothing while it is unknown who is signed in, and lets the marker go after the wait", async () => {
    window.history.replaceState(null, "", "/table/1?signin=metamask");
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    const signIn = vi.fn(noop);
    await open({ provider, signIn }, false);
    expect(window.location.search).toBe("?signin=metamask");
    await wait(5_000);
    expect(signIn).not.toHaveBeenCalled();
    expect(window.location.search).toBe("");
  });

  it("starts by itself once when opened from the MetaMask link", async () => {
    window.history.replaceState(null, "", "/table/1?signin=metamask");
    vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
    const signIn = vi.fn(noop);
    await open({ provider, signIn });
    await wait(60_000);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
  });
});
