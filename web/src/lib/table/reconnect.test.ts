import type { MyAccount } from "@telcoinpoker/shared";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectRemoteWallet, disconnectRemoteWallet, dropRemoteWallet, reconnectRemoteWallet, setRemoteChain } from "../remoteWallet";
import { anyOpenSend, takeOpenSend } from "../walletWait";
import { APP_ACCOUNT_MESSAGE, resolveWallet, withPermittedAccount } from "../wallet";
import { CONFIG } from "./fixtures";
import { useWalletSession } from "./useWalletSession";

const ADDRESS = "0x1111111111111111111111111111111111111111";

/** A fake of MetaMask's library, whose new connection the test holds back. */
const fake = vi.hoisted(() => {
  const listeners = new Set<(accounts: unknown) => void>();
  const state = { accounts: [] as string[], connecting: Promise.resolve() };
  const emit = (): void => listeners.forEach((l) => l(state.accounts));
  const inner = {
    request: async ({ method }: { method: string }) => (method === "eth_accounts" ? state.accounts : method === "eth_chainId" ? "0x7e1" : null),
    on: (event: string, listener: (value: unknown) => void) => void (event === "accountsChanged" && listeners.add(listener)),
    removeListener: (_event: string, listener: (value: unknown) => void) => void listeners.delete(listener),
  };
  const connect = vi.fn(async () => {
    await state.connecting;
    state.accounts = ["0x1111111111111111111111111111111111111111"];
    emit();
  });
  const disconnect = vi.fn(async () => {
    state.accounts = [];
    emit();
  });
  const client = {
    get accounts() {
      return state.accounts;
    },
    getProvider: () => inner,
    connect,
    disconnect,
  };
  return { state, connect, disconnect, client };
});
vi.mock("@metamask/connect-evm", () => ({ createEVMClient: async () => fake.client }));
vi.mock("../wallet", async (original) => ({ ...(await original<object>()), resolveWallet: vi.fn() }));
vi.mock("./readClient", async (original) => ({ ...(await original<object>()), watchPublicContracts: () => () => undefined }));

const ME = { address: ADDRESS, profile: null } as unknown as MyAccount;
const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} })));
const loggedOut = (): boolean => (fetcher.mock.calls as unknown[][]).some(([input]) => String(input).includes("/api/auth/logout"));
const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  fake.state.accounts = [];
  fake.state.connecting = Promise.resolve();
  vi.stubGlobal("fetch", fetcher);
  setRemoteChain(CONFIG.chainId);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function seated() {
  const provider = await connectRemoteWallet();
  vi.mocked(resolveWallet).mockResolvedValue({ provider, wallets: [] });
  const page = renderHook(() => useWalletSession(CONFIG, ME));
  await wait(10);
  return page;
}

describe("an account the app connection does not allow", () => {
  it("is said in plain words, and nothing is revoked or dropped", async () => {
    const provider = await connectRemoteWallet();
    const asked = vi.spyOn(provider, "request");
    const refused = Object.assign(new Error("Invalid parameters: must provide an Ethereum address."), { code: -32602 });
    await expect(withPermittedAccount(provider, ADDRESS, () => Promise.reject(refused))).rejects.toMatchObject({ message: APP_ACCOUNT_MESSAGE, code: -32602 });
    expect(asked).not.toHaveBeenCalled();
    expect(fake.disconnect).not.toHaveBeenCalled();
  });
});

describe("replacing a connection that stopped answering", () => {
  it("keeps the player signed in while the new one takes longer than the account poll", async () => {
    const page = await seated();
    let approve: () => void = () => undefined;
    fake.state.connecting = new Promise((done) => (approve = done));
    act(() => void reconnectRemoteWallet());
    await wait(20_000);
    expect(fake.disconnect).toHaveBeenCalledTimes(1);
    expect(loggedOut()).toBe(false);
    expect(page.result.current.me).not.toBeNull();
    await act(async () => approve());
    await wait(9_000);
    expect(loggedOut()).toBe(false);
  });

  it("does not happen by itself or on a press while a request may still be approved, and sign-out keeps the lock", async () => {
    await seated();
    await takeOpenSend(CONFIG.chainId, ADDRESS, "Add TEL");
    await reconnectRemoteWallet();
    await dropRemoteWallet();
    expect(fake.disconnect).not.toHaveBeenCalled();
    await disconnectRemoteWallet();
    expect(fake.disconnect).toHaveBeenCalledTimes(1);
    await connectRemoteWallet();
    expect(anyOpenSend()).toBe(true);
    expect(await takeOpenSend(CONFIG.chainId, ADDRESS, "Add TEL")).toBeNull();
  });
});
