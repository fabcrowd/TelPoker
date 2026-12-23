import { act, cleanup, renderHook } from "@testing-library/react";
import type { MyAccount } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reconnectWallet, resolveWallet, type Eip1193Provider } from "../wallet";
import { CONFIG } from "./fixtures";
import { useWalletSession } from "./useWalletSession";

vi.mock("../wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("./readClient", async (original) => ({ ...(await original<object>()), watchPublicContracts: () => () => undefined }));

const ME = { address: "0x1111111111111111111111111111111111111111", profile: null } as unknown as MyAccount;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A wallet that shares no account, and whose revocation never answers, so a reconnection stays in progress. */
const emptyWallet = (): Eip1193Provider => ({
  request: ({ method }) => (method === "wallet_revokePermissions" ? new Promise(() => undefined) : Promise.resolve(method === "eth_accounts" ? [] : "0x1")),
});

async function loggedOut(reconnecting: boolean): Promise<boolean> {
  const fetcher = vi.fn(async (_input: unknown, _init?: unknown) => new Response(JSON.stringify({ success: true, data: {} })));
  vi.stubGlobal("fetch", fetcher);
  const provider = emptyWallet();
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  if (reconnecting) void reconnectWallet(provider);
  const { result } = renderHook(() => useWalletSession(CONFIG, ME));
  await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  await act(() => result.current.refresh());
  return fetcher.mock.calls.some(([input]) => String(input).includes("/api/auth/logout"));
}

describe("useWalletSession while the wallet is being reconnected", () => {
  it("does not sign the player out for the empty account list", async () => {
    expect(await loggedOut(true)).toBe(false);
  });

  it("does sign out for it otherwise", async () => {
    expect(await loggedOut(false)).toBe(true);
  });
});

describe("useWalletSession sign-in", () => {
  it("pressed before the search for wallets has ended, waits for it and signs in", async () => {
    const wallet: Eip1193Provider = {
      request: ({ method }) => {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return Promise.resolve([ME.address]);
        if (method === "eth_chainId") return Promise.resolve(`0x${CONFIG.chainId.toString(16)}`);
        return Promise.resolve(method === "personal_sign" ? "0xsigned" : null);
      },
    };
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const data = String(input).includes("/challenge") ? { message: "sign me" } : ME;
      return new Response(JSON.stringify({ success: true, data }));
    }));
    let end: (found: Awaited<ReturnType<typeof resolveWallet>>) => void = () => undefined;
    vi.mocked(resolveWallet).mockReturnValue(new Promise((done) => void (end = done)));
    const { result } = renderHook(() => useWalletSession(CONFIG, null));

    let press: Promise<void> = Promise.resolve();
    act(() => void (press = result.current.signIn()));
    expect(result.current.error).toBeNull();
    end({ provider: wallet, wallets: [] });
    await act(() => press);

    expect(result.current.error).toBeNull();
    expect(result.current.me).toEqual(ME);
  });

  it("says to install a wallet once the search found none", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, null));
    await act(() => result.current.signIn());
    expect(result.current.error).toMatch(/^Install a wallet/);
  });
});
