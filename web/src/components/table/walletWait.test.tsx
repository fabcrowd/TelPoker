import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "../../lib/table/fixtures";
import { resetKeyRequestGuard } from "../../lib/table/renewKey";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const WAITING = "Waiting for your wallet…";
const HINT = "No request on your screen? Open your wallet app and look for it there.";
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const HASH = `0x${"ab".repeat(32)}`;
const never = <T,>(): Promise<T> => new Promise<T>(() => undefined);
const noop = async (): Promise<void> => undefined;

const provider = {
  request: async ({ method }: { method: string }) => {
    if (method === "eth_chainId") return "0x7e1";
    if (method === "eth_getCode") return "0x6080";
    if (method === "eth_sendTransaction") return HASH;
    return null;
  },
};
const base: WalletSession = {
  provider,
  me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never },
  account: ADDRESS, chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: null,
  meLoaded: true, chain: { provider, reader: provider, config: CONFIG, owner: ADDRESS }, error: null, networkName: "Telcoin Adiri Testnet", wallets: [],
  chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

beforeEach(() => {
  vi.useFakeTimers();
  resetKeyRequestGuard();
  localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  mocks.socket = { connected: true, authed: false, proving: false, state: null, hole: null, result: null, notice: null, noticeCode: null, send: vi.fn(), reconnect: vi.fn() };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (testId: string): HTMLButtonElement => screen.getByTestId(testId) as HTMLButtonElement;

async function open(over: Partial<WalletSession>): Promise<void> {
  mocks.session = { ...base, ...over };
  render(<TablePage tableId={1} />);
  await wait(100);
}

async function pressAndCheck(testId: string): Promise<void> {
  fireEvent.click(button(testId));
  await wait(0);
  expect(button(testId).textContent).toBe(WAITING);
  expect(button(testId).disabled).toBe(true);
  expect(screen.queryByText(HINT)).toBeNull();
  await wait(8000);
  expect(screen.getByText(HINT)).toBeTruthy();
  fireEvent.click(button(testId));
}

describe("the table page while its wallet request is open", () => {
  it("says so on the sign-in button, sends one request, and frees the button when it ends", async () => {
    let end: () => void = () => undefined;
    const signIn = vi.fn(() => new Promise<void>((done) => void (end = done)));
    await open({ me: null, account: null, signIn });
    await pressAndCheck("connect-button");
    expect(signIn).toHaveBeenCalledTimes(1);
    await act(async () => end());
    expect(button("connect-button").textContent).toBe("Sign in with your wallet");
    expect(button("connect-button").disabled).toBe(false);
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("says so on the Switch network button", async () => {
    const switchChain = vi.fn(() => never<void>());
    await open({ chainOk: false, switchChain });
    await pressAndCheck("switch-network");
    expect(switchChain).toHaveBeenCalledTimes(1);
  });

  it("says so on the renew button of the session key prompt", async () => {
    const ensureChain = vi.fn(() => never<boolean>());
    await open({ decision: "missing", ensureChain });
    await pressAndCheck("prompt-renew-key");
    expect(ensureChain).toHaveBeenCalledTimes(1);
  });

  function expectWaitingForChain(): void {
    expect(button("prompt-renew-key").textContent).toBe("Waiting for the chain");
    expect(button("prompt-renew-key").disabled).toBe(true);
    expect(screen.queryByText(HINT)).toBeNull();
  }

  it("waits for the chain on the renew button once the wallet has sent the transaction", async () => {
    await open({ decision: "missing" });
    fireEvent.click(button("prompt-renew-key"));
    await wait(10_000);
    expectWaitingForChain();
  });

  it("waits for the chain on the renew button for a renewal restored after a reload", async () => {
    localStorage.setItem(`tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`, JSON.stringify([{ hash: HASH, label: "Renew session key", chainId: CONFIG.chainId, account: ADDRESS, sentAt: Date.now() }]));
    await open({ decision: "missing" });
    expectWaitingForChain();
  });
});
