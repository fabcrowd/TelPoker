import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leavePage } from "../../lib/leavePage";
import { connectRemoteWallet, isRemoteProvider, loadRemoteWallet, reconnectRemoteWallet, walletStalled } from "../../lib/remoteWallet";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import { FLAT_QUERY } from "../../lib/table/layout";
import { STILL_OPEN_TEXT } from "../../lib/table/tx";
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
vi.mock("../../lib/remoteWallet", async (original) => ({ ...(await original<object>()), connectRemoteWallet: vi.fn(), loadRemoteWallet: vi.fn(async () => undefined), reconnectRemoteWallet: vi.fn(), walletStalled: vi.fn(() => false), isRemoteProvider: vi.fn(() => false) }));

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
  Reflect.deleteProperty(navigator, "maxTouchPoints");
});

const PHONE = "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile";
/** A touch device that keeps the link into MetaMask's browser: the library would not open the app there. */
function ipad(): void {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15");
  Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
}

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
  it("connects from this browser on a phone without a wallet, then signs in", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(PHONE);
    vi.mocked(connectRemoteWallet).mockResolvedValue(provider);
    const signIn = vi.fn(noop);
    await open({ signIn });
    expect(button().tagName).toBe("BUTTON");
    fireEvent.click(button());
    await wait(10);
    expect(connectRemoteWallet).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(leavePage).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Open this site in MetaMask" })).toBeTruthy();
  });

  it("says so when the connection is refused, and leaves the button usable", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(PHONE);
    vi.mocked(connectRemoteWallet).mockRejectedValue({ code: 4001 });
    const signIn = vi.fn(noop);
    await open({ signIn });
    fireEvent.click(button());
    await wait(10);
    expect(signIn).not.toHaveBeenCalled();
    expect(screen.getByText("You declined the request in your wallet. Nothing was signed.")).toBeTruthy();
    expect(button().disabled).toBe(false);
  });

  it("offers a signed-in player on a phone without a connection to reconnect", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(PHONE);
    const switchChain = vi.fn(noop);
    const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as never;
    await open({ me, switchChain });
    await wait(4_000);
    expect(screen.getByText("Your wallet is not connected in this browser.")).toBeTruthy();
    expect(screen.queryByTestId("switch-network")).toBeNull();
    fireEvent.click(screen.getByTestId("reconnect-wallet"));
    await wait(10);
    expect(switchChain).toHaveBeenCalledTimes(1);
  });

  it("offers Reconnect beside a wallet that stopped answering, and only a press drops the connection", async () => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(PHONE);
    vi.mocked(walletStalled).mockReturnValue(true);
    vi.mocked(isRemoteProvider).mockReturnValue(true);
    vi.mocked(reconnectRemoteWallet).mockResolvedValue(provider);
    await open({ provider });
    expect(reconnectRemoteWallet).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reconnect MetaMask" }));
    await wait(10);
    expect(reconnectRemoteWallet).toHaveBeenCalledTimes(1);
  });

  it("disables Renew, and says why, while a request is open in MetaMask", async () => {
    const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as never;
    localStorage.setItem(`tp-open-send:${CONFIG.chainId}:0x00000000000000000000000000000000000000d4`, JSON.stringify({ id: "a", label: "Add TEL", nonce: null, since: Date.now() }));
    await open({ provider, me, account: "0x00000000000000000000000000000000000000d4", chainOk: true, decision: "expired" });
    expect((screen.getByTestId("prompt-renew-key") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("prompt-renew-open").textContent).toBe(STILL_OPEN_TEXT);
  });

  it("says why Reconnect waits when another account's request is open, and offers it once that ends", async () => {
    vi.mocked(walletStalled).mockReturnValue(true);
    vi.mocked(isRemoteProvider).mockReturnValue(true);
    localStorage.setItem(`tp-open-send:${CONFIG.chainId}:0x00000000000000000000000000000000000000e5`, JSON.stringify({ id: "a", label: "Add TEL", nonce: null, since: Date.now() }));
    await open({ provider });
    expect(screen.getByTestId("reconnect-strip").textContent).toContain("Reconnect waits for a request still open there");
    expect(screen.queryByRole("button", { name: "Reconnect MetaMask" })).toBeNull();
    await wait(3 * 60_000);
    expect(screen.getByRole("button", { name: "Reconnect MetaMask" })).toBeTruthy();
  });

  it("gives the network strip its words and its button as two children", async () => {
    // An upright phone: the narrow query matches and the flat one does not.
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query !== FLAT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    mocks.socket = { ...(mocks.socket as object), state: tableState() };
    const me = { address: "0x00000000000000000000000000000000000000d4", profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } } as never;
    await open({ provider, me, account: "0x00000000000000000000000000000000000000d4", chainOk: false });
    const [words, control] = Array.from(screen.getByTestId("network-strip").children);
    expect(words!.textContent).toBe("Your wallet is not on Telcoin Adiri Testnet.");
    expect(words!.querySelector("button")).toBeNull();
    expect(control!.textContent).toContain("Switch network");
  });

  it("is a link to this table in MetaMask on an iPad that reports as a Mac", async () => {
    ipad();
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
    ipad();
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
