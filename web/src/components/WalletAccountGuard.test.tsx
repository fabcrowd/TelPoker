import type { MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiRequest } from "../lib/api";
import { accountLeft } from "../lib/walletAccount";
import { reconnectWallet, resolveWallet } from "../lib/wallet";

const mocks = vi.hoisted(() => {
  const refresh = vi.fn();
  // One router object for every render, as Next's is.
  return { path: "/" as string, refresh, router: { refresh } };
});
vi.mock("next/navigation", () => ({ usePathname: () => mocks.path, useRouter: () => mocks.router }));
vi.mock("../lib/api", async (original) => ({ ...(await original<object>()), apiRequest: vi.fn() }));
vi.mock("../lib/wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));

import { WalletAccountGuard } from "./WalletAccountGuard";

const ADDRESS = "0xAbCdEf0000000000000000000000000000000001";
const OTHER = "0x00000000000000000000000000000000000000ff";
const ME = { address: ADDRESS, profile: null } as unknown as MyAccount;
const NOTICE = "You were signed out because your wallet switched to another account. Sign in to continue with this one.";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.path = "/";
});

describe("accountLeft", () => {
  it.each([
    ["the same address", [ADDRESS], null],
    ["the same address in another letter case", [ADDRESS.toLowerCase()], null],
    ["another address", [OTHER], "switched"],
    ["no address", [], "locked"],
  ] as const)("for %s", (_, accounts, expected) => {
    expect(accountLeft(ADDRESS, accounts)).toBe(expected);
  });
});

/** A wallet whose account list can change; `emit` says so, as a wallet does. */
function fakeWallet(accounts: string[]) {
  const listeners: [string, () => void][] = [];
  const wallet = {
    accounts,
    request: vi.fn(async (_: { method: string }) => wallet.accounts as unknown),
    on: (event: string, listener: () => void) => void listeners.push([event, listener]),
    removeListener: (event: string, listener: () => void) => {
      const at = listeners.findIndex(([name, held]) => name === event && held === listener);
      if (at >= 0) listeners.splice(at, 1);
    },
    listenerCount: () => listeners.length,
    emit: () => listeners.forEach(([, listener]) => listener()),
  };
  return wallet;
}

/** /api/me answers `address`, or says signed out when it is null; a logout ends it unless `logoutFails`. */
function fakeServer(address: string | null) {
  const session = { address, logoutFails: false };
  vi.mocked(apiRequest).mockImplementation((async (path: string) => {
    if (path === "/api/auth/logout") {
      if (session.logoutFails) throw new ApiError("NETWORK", "down", 0);
      session.address = null;
      return { data: {} };
    }
    if (session.address === null) throw new ApiError("UNAUTHENTICATED", "Sign in first.", 401);
    return { data: { ...ME, address: session.address } };
  }) as never);
  return session;
}

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
const paths = () => vi.mocked(apiRequest).mock.calls.map((call) => call[0]);
const notice = () => screen.getByRole("status").textContent;

/** Mounts the guard with a wallet that shares `accounts`; `session` is the address /api/me answers with, null for none. */
async function mounted(accounts: string[] | null, me: MyAccount | null = ME, session: string | null = ADDRESS) {
  const wallet = fakeWallet(accounts ?? []);
  vi.mocked(resolveWallet).mockResolvedValue({ provider: accounts === null ? null : wallet, wallets: [] });
  const server = fakeServer(session);
  const view = render(<WalletAccountGuard me={me} />);
  await settle();
  return { wallet, server, view };
}

describe("WalletAccountGuard", () => {
  it("ends the session for another account, says why and renders the page again", async () => {
    await mounted([OTHER]);
    expect(paths()).toEqual(["/api/me", "/api/auth/logout"]);
    expect(mocks.refresh).toHaveBeenCalled();
    expect(notice()).toContain(NOTICE);
  });

  it("ends a session the page was not rendered with, as after a sign-in at the table", async () => {
    await mounted([OTHER], null);
    expect(paths()).toEqual(["/api/me", "/api/auth/logout"]);
    expect(notice()).toContain(NOTICE);
  });

  it("renders the page again when it was rendered signed out and someone is signed in", async () => {
    await mounted([ADDRESS], null);
    expect(paths()).toEqual(["/api/me"]);
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("asks who is signed in again after a client-side route change", async () => {
    const { server, view } = await mounted([OTHER], null, null);
    server.address = ADDRESS;
    mocks.path = "/leaderboard";
    view.rerender(<WalletAccountGuard me={null} />);
    await settle();
    expect(paths()).toEqual(["/api/me", "/api/me", "/api/auth/logout"]);
  });

  it("asks who is signed in on an account event, when it did not know of a session", async () => {
    const { server, wallet } = await mounted([ADDRESS], null, null);
    server.address = ADDRESS;
    wallet.accounts = [OTHER];
    wallet.emit();
    await settle();
    expect(paths()).toContain("/api/auth/logout");
  });

  it("leaves the session for the same address in another letter case", async () => {
    await mounted([ADDRESS.toLowerCase()]);
    expect(paths()).toEqual(["/api/me"]);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(notice()).toBe("");
  });

  it("signs out when the wallet shares no account", async () => {
    await mounted([]);
    expect(paths()).toContain("/api/auth/logout");
    expect(mocks.refresh).toHaveBeenCalled();
    expect(notice()).toContain("no longer shares an account");
  });

  it("does not render the page again for a visitor who is not signed in", async () => {
    await mounted([OTHER], null, null);
    expect(paths()).toEqual(["/api/me"]);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(notice()).toBe("");
  });

  it("does nothing on a page with no wallet", async () => {
    await mounted(null);
    expect(paths()).toEqual([]);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each([
    ["is for the wallet's account, signed in since the page was rendered", OTHER],
    ["has already ended", null],
  ])("only renders the page again when the session %s", async (_, session) => {
    await mounted([OTHER], ME, session);
    expect(paths()).toEqual(["/api/me"]);
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("does not end a session whose account the wallet is on by the time the server has answered", async () => {
    const wallet = fakeWallet([ADDRESS]);
    wallet.request.mockResolvedValueOnce([OTHER]);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
    fakeServer(ADDRESS);
    render(<WalletAccountGuard me={ME} />);
    await settle();
    expect(wallet.request).toHaveBeenCalledTimes(2);
    expect(paths()).toEqual(["/api/me"]);
  });

  it("does not read the accounts while the wallet is being reconnected", async () => {
    const wallet = fakeWallet([OTHER]);
    // The revocation is never answered: the reconnection stays open.
    wallet.request.mockImplementation(async ({ method }) => (method === "wallet_revokePermissions" ? new Promise(() => undefined) : wallet.accounts));
    void reconnectWallet(wallet);
    await settle();
    vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
    fakeServer(ADDRESS);
    render(<WalletAccountGuard me={ME} />);
    await settle();
    expect(wallet.request.mock.calls.map(([args]) => args.method)).not.toContain("eth_accounts");
    expect(paths()).toEqual([]);
  });

  it("claims nothing when the logout fails, and tries again at a later event", async () => {
    const wallet = fakeWallet([OTHER]);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
    const server = fakeServer(ADDRESS);
    server.logoutFails = true;
    render(<WalletAccountGuard me={ME} />);
    await settle();
    expect(notice()).toBe("");
    expect(mocks.refresh).not.toHaveBeenCalled();

    server.logoutFails = false;
    wallet.emit();
    await settle();
    expect(server.address).toBeNull();
    expect(notice()).toContain(NOTICE);
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("attaches to a wallet that announces itself late", async () => {
    const wallet = fakeWallet([OTHER]);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    fakeServer(ADDRESS);
    render(<WalletAccountGuard me={ME} />);
    await settle();
    vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
    window.dispatchEvent(new Event("eip6963:announceProvider"));
    await settle();
    expect(paths()).toEqual(["/api/me", "/api/auth/logout"]);
  });

  it("acts at the next poll on a switch it saw while busy", async () => {
    vi.useFakeTimers();
    try {
      const wallet = fakeWallet([ADDRESS]);
      vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
      fakeServer(ADDRESS);
      let answer = (): void => undefined;
      vi.mocked(apiRequest).mockImplementationOnce((() => new Promise((done) => (answer = () => done({ data: ME } as never)))) as never);
      render(<WalletAccountGuard me={ME} />);
      const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
      await tick(0);
      // The first check is still waiting for the server, so this event is dropped.
      wallet.accounts = [OTHER];
      wallet.emit();
      answer();
      await tick(0);
      expect(paths()).toEqual(["/api/me"]);
      await tick(7999);
      expect(paths()).toEqual(["/api/me"]);
      await tick(1);
      expect(paths()).toEqual(["/api/me", "/api/me", "/api/auth/logout"]);
      expect(notice()).toContain(NOTICE);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not add listeners on each render, and removes them on unmount", async () => {
    const { wallet, view } = await mounted([ADDRESS]);
    const attached = wallet.listenerCount();
    expect(attached).toBeGreaterThan(0);
    for (const path of ["/leaderboard", "/leaderboard", "/help", "/"]) {
      mocks.path = path;
      view.rerender(<WalletAccountGuard me={ME} />);
      await settle();
      expect(wallet.listenerCount()).toBe(attached);
    }
    view.unmount();
    expect(wallet.listenerCount()).toBe(0);
  });

  it("takes the notice away when it is dismissed", async () => {
    await mounted([OTHER]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(notice()).toBe("");
  });

  it("takes the notice away on a sign-in", async () => {
    const { server, wallet } = await mounted([OTHER]);
    server.address = OTHER;
    wallet.emit();
    await settle();
    expect(notice()).toBe("");
  });

  it("never touches the wallet of a signed-out visitor at the practice table", async () => {
    mocks.path = "/practice";
    const { wallet } = await mounted([OTHER], null);
    expect(wallet.request).not.toHaveBeenCalled();
  });

  it("stays away at a table, which watches the account itself", async () => {
    mocks.path = "/table/1";
    const { wallet } = await mounted([OTHER]);
    expect(wallet.request).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
