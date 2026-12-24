import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, api: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
vi.mock("../../lib/chat/useChat", () => ({ useChat: () => ({ phase: "off", messages: [] }) }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const KEY = ("0x" + "11".repeat(32)) as `0x${string}`;
const provider = { request: async ({ method }: { method: string }) => (method === "eth_chainId" ? "0x7e1" : method === "eth_getCode" ? "0x6080" : "0x" + "ab".repeat(32)) };
const seated: WalletSession = {
  provider, me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never }, meLoaded: true, account: ADDRESS,
  chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: KEY, chain: { provider, reader: provider, config: CONFIG }, error: null,
  networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

const send = vi.fn(() => true);
function socketOf(state: PublicTableState, extra: Partial<TableSocket> = {}): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn(), ...extra };
}
const myTurn = (seq: number): PublicTableState =>
  tableState({ hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: { seat: 0, seq, legal: { fold: true, check: true, call: null, raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 30_000 } } });

beforeEach(() => {
  localStorage.clear();
  send.mockClear();
  mocks.api.mockReset().mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = seated;
  mocks.socket = socketOf(myTurn(1));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(): Promise<(socket: TableSocket) => void> {
  const { rerender } = render(<TablePage tableId={1} />);
  await vi.waitFor(() => expect(mocks.api).toHaveBeenCalled());
  await act(async () => undefined);
  return (socket) => {
    mocks.socket = socket;
    rerender(<TablePage tableId={1} />);
  };
}

async function press(): Promise<(socket: TableSocket) => void> {
  const update = await open();
  fireEvent.click(screen.getByTestId("act-check"));
  await vi.waitFor(() => expect(screen.getByTestId("seat-0-action-pending").textContent).toBe("Check, sent"));
  expect(send).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId("seat-1-action-pending")).toBeNull();
  return update;
}

const pendingTag = (): HTMLElement | null => screen.queryByTestId("seat-0-action-pending");

describe("my own action at my seat before the chain confirms it", () => {
  it("goes away when the server refuses it", async () => {
    const update = await press();
    update(socketOf(myTurn(1), { notice: "Not now.", noticeSeq: 1 }));
    expect(pendingTag()).toBeNull();
  });

  it("goes away when the connection drops, and does not come back with it", async () => {
    const update = await press();
    update(socketOf(myTurn(1), { connected: false, authed: false }));
    expect(pendingTag()).toBeNull();
    update(socketOf(myTurn(1)));
    expect(pendingTag()).toBeNull();
  });

  it("goes away when the turn moves on", async () => {
    const update = await press();
    update(socketOf(myTurn(2)));
    expect(pendingTag()).toBeNull();
  });
});

describe("what the page tells the bar", () => {
  it("that it is reconnecting", async () => {
    mocks.socket = socketOf(myTurn(1), { connected: false, authed: false });
    await open();
    expect(screen.getByTestId("act-blocked").textContent).toBe("Reconnecting to the table...");
  });

  it("that the session key is being proven", async () => {
    mocks.socket = socketOf(myTurn(1), { authed: false, proving: true });
    await open();
    expect(screen.getByTestId("act-blocked").textContent).toBe("Proving your session key...");
  });

  it("nothing once the wait for the proof is over, proven or not", async () => {
    mocks.socket = socketOf(myTurn(1), { authed: false, proving: false });
    await open();
    expect(screen.queryByTestId("act-blocked")).toBeNull();
    for (const id of ["act-fold", "act-check"]) expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(false);
  });

  it("nothing without a session key", async () => {
    mocks.session = { ...seated, decision: "expired", sessionKey: null };
    mocks.socket = socketOf(myTurn(1), { authed: false });
    await open();
    expect(screen.queryByTestId("act-blocked")).toBeNull();
  });
});
