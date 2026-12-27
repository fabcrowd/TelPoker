import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = "0x00000000000000000000000000000000000000d4";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** A fake of the library: nothing here reaches a network. */
const fake = vi.hoisted(() => {
  const listeners = new Map<string, Set<(value: unknown) => void>>();
  const state = { accounts: [] as string[], imports: 0 };
  const inner = {
    request: vi.fn(async (_args: { method: string }): Promise<unknown> => "answer"),
    on: vi.fn((event: string, listener: (value: unknown) => void) => void (listeners.get(event) ?? listeners.set(event, new Set()).get(event))!.add(listener)),
    removeListener: vi.fn((event: string, listener: (value: unknown) => void) => void listeners.get(event)?.delete(listener)),
  };
  const client = {
    get accounts() {
      return state.accounts;
    },
    getProvider: () => inner,
    connect: vi.fn(async (_options: unknown) => void (state.accounts = ["0x00000000000000000000000000000000000000d4"])),
    disconnect: vi.fn(async () => void (state.accounts = [])),
  };
  const createEVMClient = vi.fn(async (_options: unknown) => client);
  return { state, inner, client, createEVMClient, emit: (event: string, value: unknown) => listeners.get(event)?.forEach((l) => l(value)) };
});

vi.mock("./leavePage", () => ({ leavePage: vi.fn() }));
vi.mock("@metamask/connect-evm", () => {
  fake.state.imports += 1;
  return { createEVMClient: fake.createEVMClient };
});

const agent = (value: string): void => void vi.spyOn(navigator, "userAgent", "get").mockReturnValue(value);
const remote = async (chainId: number | null = 2017) => {
  const lib = await import("./remoteWallet");
  if (chainId !== null) lib.setRemoteChain(chainId);
  return lib;
};

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  fake.state.accounts = [];
  fake.state.imports = 0;
  agent(IPHONE);
});
afterEach(() => {
  vi.restoreAllMocks();
  fake.createEVMClient.mockClear();
  fake.client.connect.mockClear();
  fake.client.disconnect.mockClear();
  fake.inner.request.mockClear();
});

describe("where a connection from this browser is used", () => {
  it.each([
    ["a phone", IPHONE, true],
    ["a desktop", DESKTOP, false],
    // The library takes it for a desktop and would not open the app.
    ["an iPad that reports as a Mac", IPAD_AS_MAC, false],
  ])("on %s: %s", async (_name, userAgent, usable) => {
    agent(userAgent);
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 5 });
    if (userAgent === DESKTOP) Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
    expect((await remote()).remoteWalletUsable()).toBe(usable);
    Reflect.deleteProperty(navigator, "maxTouchPoints");
  });
});

describe("the connection to the MetaMask app", () => {
  it("is made with analytics off, no dialog, no announcement, and the preset's chain only", async () => {
    await (await remote()).connectRemoteWallet();
    const rpc = ADIRI_PRESET_ENV.TELCOIN_RPC_URLS;
    expect(fake.createEVMClient).toHaveBeenCalledExactlyOnceWith({
      dapp: { name: "TelcoinPoker", url: window.location.origin },
      api: { supportedNetworks: { "0x7e1": rpc } },
      analytics: { enabled: false },
      ui: { headless: true },
      skipAutoAnnounce: true,
      mobile: { preferredOpenLink: expect.any(Function) },
    });
    expect(fake.client.connect).toHaveBeenCalledExactlyOnceWith({ chainIds: ["0x7e1"] });
  });

  it("gives a provider that connects once and passes every other call on", async () => {
    const lib = await remote();
    const provider = await lib.connectRemoteWallet();
    expect(await provider.request({ method: "eth_requestAccounts" })).toEqual([ADDRESS]);
    expect(await provider.request({ method: "personal_sign", params: ["0x1", ADDRESS] })).toBe("answer");
    expect(fake.client.connect).toHaveBeenCalledTimes(1);
    expect(fake.inner.request).toHaveBeenCalledExactlyOnceWith({ method: "personal_sign", params: ["0x1", ADDRESS] });
    expect(lib.isRemoteProvider(provider)).toBe(true);
    expect(await lib.connectRemoteWallet()).toBe(provider);
  });

  it("connects again after the site's permission was revoked", async () => {
    const provider = await (await remote()).connectRemoteWallet();
    fake.state.accounts = [];
    expect(await provider.request({ method: "eth_requestAccounts" })).toEqual([ADDRESS]);
    expect(fake.client.connect).toHaveBeenCalledTimes(2);
  });

  it("passes on a change of account", async () => {
    const provider = (await (await remote()).connectRemoteWallet()) as unknown as { on(e: string, l: (v: unknown) => void): void; removeListener(e: string, l: (v: unknown) => void): void };
    const seen = vi.fn();
    provider.on("accountsChanged", seen);
    fake.emit("accountsChanged", ["0x2"]);
    provider.removeListener("accountsChanged", seen);
    fake.emit("accountsChanged", ["0x3"]);
    expect(seen).toHaveBeenCalledExactlyOnceWith(["0x2"]);
  });

  it("passes on a refusal, and keeps nothing", async () => {
    fake.client.connect.mockRejectedValueOnce({ code: 4001 });
    const lib = await remote();
    await expect(lib.connectRemoteWallet()).rejects.toEqual({ code: 4001 });
    expect(localStorage.getItem(lib.REMOTE_WALLET_KEY)).toBeNull();
  });

  it("says so when the library does not load, and tries again at the next press", async () => {
    fake.createEVMClient.mockRejectedValueOnce(new Error("chunk failed"));
    const lib = await remote();
    await expect(lib.connectRemoteWallet()).rejects.toThrow(lib.REMOTE_LOAD_MESSAGE);
    await expect(lib.connectRemoteWallet()).resolves.toBeTruthy();
  });
});

describe("after a reload", () => {
  it("picks the connection up again without a new prompt", async () => {
    const first = await remote();
    await first.connectRemoteWallet();
    fake.client.connect.mockClear();
    vi.resetModules();
    const lib = await remote();
    const provider = await lib.restoreRemoteWallet();
    expect(provider && lib.isRemoteProvider(provider)).toBe(true);
    expect(fake.client.connect).not.toHaveBeenCalled();
  });

  it("is what resolveWallet answers, when the page has no wallet of its own", async () => {
    await (await remote()).connectRemoteWallet();
    const { resolveWallet } = await import("./wallet");
    const lib = await remote();
    const { provider } = await resolveWallet();
    expect(provider && lib.isRemoteProvider(provider)).toBe(true);
  });

  it("leaves a wallet in the page first, without loading the library", async () => {
    localStorage.setItem((await remote()).REMOTE_WALLET_KEY, "1");
    const page = window as unknown as { ethereum?: unknown };
    page.ethereum = fake.inner;
    const { resolveWallet } = await import("./wallet");
    expect((await resolveWallet()).provider).toBe(fake.inner);
    delete page.ethereum;
    expect(fake.state.imports).toBe(0);
  });

  it.each([
    ["a phone that never connected", IPHONE, false],
    ["a desktop", DESKTOP, true],
  ])("never loads the library on %s", async (_name, userAgent, stored) => {
    agent(userAgent);
    const lib = await remote();
    if (stored) localStorage.setItem(lib.REMOTE_WALLET_KEY, "1");
    expect(await lib.restoreRemoteWallet()).toBeNull();
    expect(fake.state.imports).toBe(0);
  });

  it("answers no wallet when the connection is gone", async () => {
    const lib = await remote();
    localStorage.setItem(lib.REMOTE_WALLET_KEY, "1");
    expect(await lib.restoreRemoteWallet()).toBeNull();
  });
});

describe("the link that opens MetaMask to approve", () => {
  const SIGN = "metamask://connect/mwp?id=session-1";

  /** A connection, with a signature that waits for an answer. */
  async function pending() {
    const lib = await remote();
    const { leavePage } = await import("./leavePage");
    vi.mocked(leavePage).mockClear();
    const provider = await lib.connectRemoteWallet();
    const options = fake.createEVMClient.mock.calls[0]![0] as { mobile: { preferredOpenLink(link: string, target?: string): void } };
    let answer: (value: unknown) => void = () => undefined;
    let refuse: (cause: unknown) => void = () => undefined;
    fake.inner.request.mockImplementationOnce(() => new Promise((resolve, reject) => ([answer, refuse] = [resolve, reject])));
    const signing = provider.request({ method: "personal_sign", params: [] });
    signing.catch(() => undefined);
    const open = (link: string): void => options.mobile.preferredOpenLink(link, "_self");
    return { lib, provider, open, leavePage, signing, answer: (v: unknown) => answer(v), refuse: (c: unknown) => refuse(c) };
  }

  it("is published for a tap, and opened as the library would open it", async () => {
    const { lib, open, leavePage } = await pending();
    const seen = vi.fn();
    const stop = lib.watchAppLink(seen);
    open(SIGN);
    expect(lib.pendingAppLink()).toBe(SIGN);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(leavePage).toHaveBeenCalledExactlyOnceWith(SIGN);
    expect(JSON.stringify({ ...localStorage })).not.toContain("mwp");
    stop();
  });

  it.each(["answered", "refused"])("is taken away when the request is %s", async (end) => {
    const { lib, open, signing, answer, refuse } = await pending();
    open(SIGN);
    if (end === "answered") answer("0xsigned");
    else refuse({ code: 4001 });
    await signing.catch(() => undefined);
    expect(lib.pendingAppLink()).toBeNull();
  });

  it("stays while the page reads from the wallet", async () => {
    const { lib, provider, open } = await pending();
    open(SIGN);
    await provider.request({ method: "eth_chainId" });
    await provider.request({ method: "eth_accounts" });
    expect(lib.pendingAppLink()).toBe(SIGN);
  });

  it("is not published for a request that is already over", async () => {
    const { lib, open, signing, answer } = await pending();
    answer("0xsigned");
    await signing;
    open(SIGN);
    expect(lib.pendingAppLink()).toBeNull();
  });

  it.each(["https://metamask.app.link/connect/mwp?p=a", "https://link.metamask.io/connect/mwp?p=a", "metamask://connect/mwp?p=a&c=1"])("accepts %s", async (link) => {
    const { lib, open } = await pending();
    open(link);
    expect(lib.pendingAppLink()).toBe(link);
  });

  it.each(["javascript:alert(1)", "https://evil.example/", "http://metamask.app.link/", "https://metamask.app.link.evil.example/", "https://evil.example@evil.example/metamask.app.link", "not an address"])(
    "drops %s",
    async (link) => {
      const { lib, open, leavePage } = await pending();
      open(link);
      expect(lib.pendingAppLink()).toBeNull();
      expect(leavePage).not.toHaveBeenCalled();
    },
  );

  it("of a connection is taken away when the request for it expires", async () => {
    const { lib, open } = await pending();
    vi.useFakeTimers();
    open("metamask://connect/mwp?p=a&c=1");
    vi.advanceTimersByTime(59_000);
    expect(lib.pendingAppLink()).not.toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(lib.pendingAppLink()).toBeNull();
    vi.useRealTimers();
  });
});

describe("the chain", () => {
  it("is the configured table's: with none, or one the site has no preset for, the library is not used", async () => {
    const lib = await remote(null);
    expect(lib.remoteWalletUsable()).toBe(false);
    lib.setRemoteChain(12345);
    expect(lib.remoteWalletUsable()).toBe(false);
    lib.setRemoteChain(2017);
    expect(lib.remoteWalletUsable()).toBe(true);
  });
});

describe("a connection that no longer answers", () => {
  it("is named after an approval times out, and replaced only when the player asks", async () => {
    const lib = await remote();
    const provider = await lib.connectRemoteWallet();
    fake.inner.request.mockRejectedValueOnce(Object.assign(new Error("RPCErr53: RPC Client invoke method reason (Transport request timed out)"), { code: 53 }));
    await expect(provider.request({ method: "personal_sign", params: [] })).rejects.toThrow();
    expect(lib.walletStalled()).toBe(true);
    expect(fake.client.disconnect).not.toHaveBeenCalled();
    await lib.reconnectRemoteWallet();
    expect(fake.client.disconnect).toHaveBeenCalledTimes(1);
    expect(lib.walletStalled()).toBe(false);
  });
});

describe("sign-out", () => {
  it("ends the connection and forgets it", async () => {
    const lib = await remote();
    await lib.connectRemoteWallet();
    await lib.disconnectRemoteWallet();
    expect(fake.client.disconnect).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(lib.REMOTE_WALLET_KEY)).toBeNull();
  });

  it("loads nothing when there is no connection", async () => {
    await (await remote()).disconnectRemoteWallet();
    expect(fake.state.imports).toBe(0);
  });
});
