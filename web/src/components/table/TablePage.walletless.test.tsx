// A signed-in player in a browser with no wallet (useWalletSession's `walletMissing`): the reads come from the public node, what only
// a wallet can send says so, and the ordinary Leave table still works.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, api: vi.fn(), check: vi.fn(), push: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined, push: mocks.push }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/chat/useChat", () => ({ useChat: () => ({ phase: "off", messages: [] }) }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));
vi.mock("../../lib/table/commitment", async (original) => ({ ...(await original<object>()), checkHoleCards: mocks.check }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const KEY = ("0x" + "11".repeat(32)) as `0x${string}`;
const publicNode = { request: async () => "0x" };
const playChain = { provider: publicNode, reader: publicNode, config: CONFIG, owner: ADDRESS as `0x${string}` };
const walletless: WalletSession = {
  provider: null, me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never }, meLoaded: true, account: ADDRESS,
  chainOk: false, wallet: null, lobby: 5n, decision: "ready", sessionKey: KEY, chain: null, walletMissing: true, playChain, error: null,
  networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop, ensureChain: async () => false, switchChain: noop, refresh: noop,
};
const visitor: WalletSession = { ...walletless, me: null, account: null, lobby: null, decision: null, sessionKey: null, walletMissing: false, playChain: null };

function socketOf(state: PublicTableState, extra: Partial<TableSocket> = {}): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn(), ...extra };
}
const dealt = tableState({ hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } });
const HOLE = { handId: "9", seat: 0, cards: [12, 25] as [number, number], salt: KEY };

const settle = async (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
async function show(): Promise<void> {
  render(<TablePage tableId={1} />);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  mocks.api.mockReset().mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  mocks.check.mockReset().mockResolvedValue("match");
  mocks.push.mockReset();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = walletless;
  mocks.socket = socketOf(dealt, { hole: HOLE });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("my cards without a wallet", () => {
  it("are checked against the chain through the public node", async () => {
    await show();
    expect(screen.getByTestId("commitment-ok")).toBeTruthy();
    expect(mocks.check.mock.calls[0]![0]).toBe(playChain);
  });

  it("warn when they do not match", async () => {
    mocks.check.mockResolvedValue("mismatch");
    await show();
    expect(screen.getByTestId("commitment-warning")).toBeTruthy();
  });
});

describe("the ways out without a wallet", () => {
  it("say that force exit and void need one, and offer the way there", async () => {
    await show();
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    const help = screen.getByTestId("drawer-panel-help");
    expect(help.textContent).toContain("Force exit and voiding a stalled hand need your wallet");
    expect(help.querySelector('[data-testid="no-wallet-link"]')).not.toBeNull();
    expect([...help.querySelectorAll("button")].filter((b) => /force exit|void|from my wallet/i.test(b.textContent ?? ""))).toEqual([]);
  });

  it("say it too while the table's state is not available, so whether I am seated is not known", async () => {
    mocks.socket = { ...socketOf(tableState()), state: null };
    await show();
    fireEvent.click(screen.getByTestId("drawer-tab-help"));
    expect(screen.getByTestId("drawer-panel-help").textContent).toContain("Force exit and voiding a stalled hand need your wallet");
  });

  it("leave the table with the session key", async () => {
    const send = vi.fn(() => true);
    mocks.socket = socketOf(tableState(), { send });
    await show();
    vi.useRealTimers();
    fireEvent.click(screen.getByTestId("leave-table"));
    await vi.waitFor(() => expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "leave" })));
    await vi.waitFor(() => expect(screen.getByTestId("seat-0").textContent).toContain("Leaving"));
  });

  it("offer no wallet button where a leave could not be sent, nor on a halted table", async () => {
    mocks.session = { ...walletless, decision: "expired", sessionKey: null };
    mocks.socket = socketOf(tableState({ status: "halted", haltReason: "x" }));
    await show();
    fireEvent.click(screen.getByTestId("leave-table"));
    await settle();
    expect(screen.queryByTestId("notice-leave-direct")).toBeNull();
    expect(screen.getByTestId("table-halted").textContent).not.toContain("You can still leave from your wallet");
  });
});

describe("a tap on an empty seat by a visitor", () => {
  const tap = async (): Promise<void> => {
    fireEvent.click(screen.getAllByTestId(/^empty-seat-/)[0]!);
    await settle();
  };

  it("does nothing while who is signed in is not known", async () => {
    mocks.session = { ...visitor, meUnknown: () => true };
    mocks.socket = socketOf(tableState());
    await show();
    await tap();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("leads to the sign-in once nobody is", async () => {
    mocks.session = { ...visitor, meUnknown: () => false };
    mocks.socket = socketOf(tableState());
    await show();
    await tap();
    expect(mocks.push).toHaveBeenCalledWith("/login?next=%2Ftable%2F1");
  });
});
