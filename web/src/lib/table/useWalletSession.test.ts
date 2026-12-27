import { act, cleanup, renderHook } from "@testing-library/react";
import type { MyAccount } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reconnectWallet, resolveWallet, signInWithWallet, type Eip1193Provider } from "../wallet";
import { lobbyBalance, sessionKeyOf, walletBalance } from "./chain";
import { CONFIG } from "./fixtures";
import { decideSessionKey, refreshStoredKey } from "./sessionKey";
import { useWalletSession } from "./useWalletSession";
import { connectRemoteWallet, remoteWalletUsable } from "../remoteWallet";

// The reads and the key decision pass through to the real code unless a test says otherwise.
vi.mock("./chain", async (original) => {
  const real = await original<typeof import("./chain")>();
  return { ...real, walletBalance: vi.fn(real.walletBalance), lobbyBalance: vi.fn(real.lobbyBalance), sessionKeyOf: vi.fn(real.sessionKeyOf) };
});
vi.mock("./sessionKey", async (original) => {
  const real = await original<typeof import("./sessionKey")>();
  return { ...real, refreshStoredKey: vi.fn(real.refreshStoredKey), decideSessionKey: vi.fn(real.decideSessionKey) };
});

vi.mock("../wallet", async (original) => {
  const real = await original<typeof import("../wallet")>();
  return { ...real, resolveWallet: vi.fn(), signInWithWallet: vi.fn(real.signInWithWallet) };
});
vi.mock("./readClient", async (original) => ({ ...(await original<object>()), watchPublicContracts: () => () => undefined }));
vi.mock("../remoteWallet", async (original) => ({ ...(await original<object>()), remoteWalletUsable: vi.fn(() => false), connectRemoteWallet: vi.fn() }));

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

/** A wallet on the table's chain that shares `accounts`. */
const sharingWallet = (accounts: string[]): Eip1193Provider => ({
  request: ({ method }) => Promise.resolve(method === "eth_accounts" ? accounts : `0x${CONFIG.chainId.toString(16)}`),
});

async function signedIn(accounts: string[]) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }))));
  vi.mocked(resolveWallet).mockResolvedValue({ provider: sharingWallet(accounts), wallets: [] });
  const { result } = renderHook(() => useWalletSession(CONFIG, ME));
  await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  return result;
}

describe("useWalletSession says why it signed the player out", () => {
  it("says the wallet is locked when it shares no account", async () => {
    const result = await signedIn([]);
    expect(result.current.me).toBeNull();
    expect(result.current.error).toBe("Your wallet is locked or no longer shares an account with this site, so you were signed out. Unlock it and sign in again.");
  });

  it("says the account switched when it shares another one", async () => {
    const result = await signedIn(["0x2222222222222222222222222222222222222222"]);
    expect(result.current.me).toBeNull();
    expect(result.current.error).toBe("Your wallet switched to a different account, so you were signed out. Sign in again with the account you want to play with.");
  });
});

describe("useWalletSession forgets what it read for an account it leaves", () => {
  const KEY = `0x${"ab".repeat(32)}` as const;

  function readsAnswer(): void {
    vi.mocked(walletBalance).mockResolvedValue(7n);
    vi.mocked(lobbyBalance).mockResolvedValue(42n);
    vi.mocked(sessionKeyOf).mockResolvedValue({ key: "0x3333333333333333333333333333333333333333", expiry: 99n });
    vi.mocked(refreshStoredKey).mockReturnValue(KEY as unknown as ReturnType<typeof refreshStoredKey>);
    vi.mocked(decideSessionKey).mockReturnValue("ready");
  }

  const read = (s: ReturnType<typeof useWalletSession>) => ({ lobby: s.lobby, wallet: s.wallet, sessionKey: s.sessionKey, decision: s.decision, keyExpiry: s.keyExpiry });
  const NOTHING = { lobby: null, wallet: null, sessionKey: null, decision: null, keyExpiry: null };
  const READ = { lobby: 42n, wallet: 7n, sessionKey: KEY, decision: "ready", keyExpiry: 99n };

  it("when another wallet is chosen", async () => {
    readsAnswer();
    const result = await signedIn([ME.address]);
    expect(read(result.current)).toEqual(READ);
    await act(async () => result.current.chooseWallet("other.rdns"));
    expect(read(result.current)).toEqual(NOTHING);
  });

  it("when the wallet's account signs the player out", async () => {
    readsAnswer();
    const accounts = [ME.address as string];
    const result = await signedIn(accounts);
    expect(read(result.current)).toEqual(READ);
    accounts.length = 0;
    await act(() => result.current.refresh());
    expect(read(result.current)).toEqual(NOTHING);
  });

  it.each([
    ["a signed-in player", ME, false],
    ["a wallet alone, with the service down", null, true],
  ])("and a read still in flight for %s does not bring it back", async (_, me, serviceDown) => {
    readsAnswer();
    let answer: (wei: bigint) => void = () => undefined;
    vi.mocked(lobbyBalance).mockReturnValue(new Promise<bigint>((done) => void (answer = done)));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }))));
    vi.mocked(resolveWallet).mockResolvedValue({ provider: sharingWallet([ME.address]), wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, me, serviceDown));
    const tick = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    await tick();
    const held = answer;
    // Whatever is asked after the switch never answers, so only the old read can write.
    vi.mocked(lobbyBalance).mockReturnValue(new Promise<bigint>(() => undefined));
    await act(async () => result.current.chooseWallet("other.rdns"));
    held(42n);
    await tick();
    expect(read(result.current)).toEqual(NOTHING);
  });
});

describe("useWalletSession when the server could not say who is signed in", () => {
  afterEach(() => void vi.useRealTimers());

  const signedInAnswer = (): Response => new Response(JSON.stringify({ success: true, data: ME }));
  const signedOutAnswer = (): Response => new Response(JSON.stringify({ success: false, error: { code: "UNAUTHENTICATED", message: "no" } }), { status: 401 });
  const down = (): Promise<Response> => Promise.reject(new Error("down"));
  const tick = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  async function opened(answer: () => Response | Promise<Response>, serviceDown = false, known = false, accounts: string[] = [ME.address]) {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (_input: unknown, _init?: unknown) => answer());
    vi.stubGlobal("fetch", fetcher);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: sharingWallet(accounts), wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, null, serviceDown, known));
    await tick();
    const asked = (): number => fetcher.mock.calls.filter(([input]) => String(input).endsWith("/api/me")).length;
    return { result, asked, fetcher };
  }

  it("asks the browser's own /api/me once and takes the account", async () => {
    const { result, asked } = await opened(signedInAnswer);
    expect(asked()).toBe(1);
    expect(result.current.me).toEqual(ME);
    await tick(20_000);
    expect(asked()).toBe(1);
  });

  it("stops asking when the visitor is signed out", async () => {
    const { result, asked } = await opened(signedOutAnswer);
    expect(asked()).toBe(1);
    await tick(20_000);
    expect(asked()).toBe(1);
    expect(result.current.me).toBeNull();
  });

  it("asks again at the next tick after a failure", async () => {
    let failing = true;
    const { result, asked } = await opened(() => (failing ? down() : signedInAnswer()));
    expect(asked()).toBe(1);
    expect(result.current.me).toBeNull();
    failing = false;
    await tick(8000);
    expect(asked()).toBe(2);
    expect(result.current.me).toEqual(ME);
  });

  it("never has two requests at once", async () => {
    const { asked } = await opened(() => new Promise<Response>(() => undefined));
    await tick(20_000);
    expect(asked()).toBe(1);
  });

  it("does not ask when the server did know", async () => {
    const { asked } = await opened(signedInAnswer, false, true);
    await tick(20_000);
    expect(asked()).toBe(0);
  });

  it("does not ask while the service is down", async () => {
    const { asked } = await opened(signedInAnswer, true);
    await tick(20_000);
    expect(asked()).toBe(0);
  });

  it("stops asking once another wallet is chosen, and drops the answer in flight", async () => {
    let answer: (r: Response) => void = () => undefined;
    const { result, asked } = await opened(() => new Promise<Response>((done) => void (answer = done)));
    const first = answer;
    await act(async () => result.current.chooseWallet("other.rdns"));
    first(signedInAnswer());
    await tick(20_000);
    expect(result.current.me).toBeNull();
    expect(asked()).toBe(1);
  });

  const OTHER = { address: "0x2222222222222222222222222222222222222222", profile: null } as unknown as MyAccount;

  /** A page whose /api/me request is still pending, with a sign-in pressed and waiting for the wallet's signature. */
  async function signingInWhileAsking(accounts: string[]) {
    let answer: (r: Response) => void = () => undefined;
    let sign: (account: MyAccount) => void = () => undefined;
    let refuse: (cause: Error) => void = () => undefined;
    vi.mocked(signInWithWallet).mockReturnValueOnce(new Promise<MyAccount>((done, fail) => void ((sign = done), (refuse = fail))));
    const page = await opened(() => new Promise<Response>((done) => void (answer = done)), false, false, accounts);
    let press: Promise<void> = Promise.resolve();
    await act(async () => void (press = page.result.current.signIn()));
    await tick();
    const settle = async (end: () => void): Promise<void> => {
      end();
      await act(() => press);
      await tick();
    };
    return {
      ...page,
      answerMe: async (): Promise<void> => (answer(signedInAnswer()), await tick()),
      signed: (account: MyAccount) => settle(() => sign(account)),
      refused: () => settle(() => refuse(new Error("no"))),
    };
  }

  it("drops an /api/me answer for an earlier account that arrives during a sign-in", async () => {
    const page = await signingInWhileAsking([OTHER.address]);
    await page.answerMe();
    await page.signed(OTHER);
    expect(page.result.current.me).toEqual(OTHER);
    expect(page.fetcher.mock.calls.filter(([input]) => String(input).includes("/api/auth/logout"))).toEqual([]);
  });

  it("asks again after a failed sign-in that made it drop the answer", async () => {
    const page = await signingInWhileAsking([ME.address]);
    await page.answerMe();
    await page.refused();
    expect(page.result.current.me).toBeNull();
    await tick(8000);
    await page.answerMe();
    expect(page.asked()).toBe(2);
    expect(page.result.current.me).toEqual(ME);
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

  it("keeps a wallet that arrived after the page's first search", async () => {
    const wallet = sharingWallet([ME.address]);
    vi.mocked(resolveWallet).mockResolvedValueOnce({ provider: null, wallets: [] }).mockResolvedValue({ provider: wallet, wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, null));
    await act(async () => undefined);
    await act(() => result.current.signIn());
    expect(result.current.provider).toBe(wallet);
  });

  it("says to install a wallet once the search found none", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    const { result } = renderHook(() => useWalletSession(CONFIG, null));
    await act(() => result.current.signIn());
    expect(result.current.error).toMatch(/^Install a wallet/);
  });
});

describe("useWalletSession for a signed-in player on a phone whose connection to MetaMask is gone", () => {
  it("connects again when the network control is pressed", async () => {
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    vi.mocked(remoteWalletUsable).mockReturnValue(true);
    const wallet = sharingWallet([ME.address]);
    vi.mocked(connectRemoteWallet).mockResolvedValue(wallet);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }))));
    const { result } = renderHook(() => useWalletSession(CONFIG, ME));
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    await act(() => result.current.switchChain());
    expect(result.current.provider).toBe(wallet);
    // The connection is made on the table's chain: once read, no network is left to ask for.
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect(result.current.chainOk).toBe(true);
  });

  it("moves a connected wallet that is on another network to the table's chain", async () => {
    let chain = "0x1";
    const methods: string[] = [];
    const wallet: Eip1193Provider = {
      request: async ({ method }) => {
        methods.push(method);
        if (method === "eth_accounts") return [ME.address];
        if (method === "wallet_switchEthereumChain") chain = `0x${CONFIG.chainId.toString(16)}`;
        return method === "eth_chainId" ? chain : null;
      },
    };
    vi.mocked(remoteWalletUsable).mockReturnValue(true);
    vi.mocked(walletBalance).mockResolvedValue(7n);
    vi.mocked(lobbyBalance).mockResolvedValue(42n);
    vi.mocked(sessionKeyOf).mockResolvedValue({ key: "0x3333333333333333333333333333333333333333", expiry: 99n });
    vi.mocked(resolveWallet).mockResolvedValue({ provider: wallet, wallets: [] });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true, data: {} }))));
    const { result } = renderHook(() => useWalletSession(CONFIG, ME));
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect(result.current.chainOk).toBe(false);
    await act(() => result.current.switchChain());
    expect(methods).toContain("wallet_switchEthereumChain");
    expect(result.current.chainOk).toBe(true);
  });
});

describe("useWalletSession for a signed-in player in a browser with no wallet and no way to one", () => {
  it("reads the lobby balance and the session key from the public node, and can send nothing", async () => {
    vi.mocked(remoteWalletUsable).mockReturnValue(false);
    vi.mocked(resolveWallet).mockResolvedValue({ provider: null, wallets: [] });
    vi.mocked(lobbyBalance).mockResolvedValue(42n);
    vi.mocked(sessionKeyOf).mockResolvedValue({ key: "0x3333333333333333333333333333333333333333", expiry: 99n });
    vi.mocked(refreshStoredKey).mockReturnValue(`0x${"ab".repeat(32)}` as unknown as ReturnType<typeof refreshStoredKey>);
    vi.mocked(decideSessionKey).mockReturnValue("ready");
    const { result } = renderHook(() => useWalletSession(CONFIG, ME));
    await act(async () => void (await new Promise((done) => setTimeout(done, 0))));
    expect(result.current).toMatchObject({ walletMissing: true, account: ME.address, lobby: 42n, decision: "ready", provider: null, chain: null });
    expect(result.current.playChain?.owner).toBe(ME.address);
  });
});
