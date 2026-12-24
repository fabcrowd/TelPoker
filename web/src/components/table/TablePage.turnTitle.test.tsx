import { act, cleanup, render } from "@testing-library/react";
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

function socketOf(state: PublicTableState): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn() };
}
const turnOf = (seat: number, seq: number): PublicTableState =>
  tableState({ hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: { seat, seq, legal: { fold: true, check: true, call: null, raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 30_000 } } });

const BASE = "Table 1 | TelcoinPoker";

beforeEach(() => {
  document.title = BASE;
  localStorage.clear();
  mocks.api.mockReset().mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = seated;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(state: PublicTableState): Promise<(next: PublicTableState) => void> {
  mocks.socket = socketOf(state);
  const { rerender } = render(<TablePage tableId={1} />);
  await vi.waitFor(() => expect(mocks.api).toHaveBeenCalled());
  await act(async () => undefined);
  return (next) => {
    mocks.socket = socketOf(next);
    rerender(<TablePage tableId={1} />);
  };
}

describe("the screen of a table", () => {
  it("is kept on while the player is seated, and not while they are watching", async () => {
    const request = vi.fn(async () => ({ released: false, release: async () => undefined }));
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });
    try {
      mocks.session = { ...seated, me: { address: ADDRESS, profile: { username: "zed", country: "NL", memberSince: "2026-01-01" } as never } };
      await open(turnOf(1, 1));
      expect(request).not.toHaveBeenCalled();
      cleanup();
      mocks.session = seated;
      await open(turnOf(1, 1));
      expect(request).toHaveBeenCalledWith("screen");
    } finally {
      Reflect.deleteProperty(navigator, "wakeLock");
    }
  });
});

describe("the tab title of a table", () => {
  it("starts with Your turn on the player's own turn, and not after it", async () => {
    const update = await open(turnOf(0, 1));
    expect(document.title).toBe(`Your turn · ${BASE}`);
    update(turnOf(1, 2));
    expect(document.title).toBe(BASE);
  });

  it("drops Your turn once the server has the player's action", async () => {
    const update = await open(turnOf(0, 1));
    const answered = turnOf(0, 1);
    update({ ...answered, hand: answered.hand && { ...answered.hand, turn: answered.hand.turn && { ...answered.hand.turn, received: true } } });
    expect(document.title).toBe(BASE);
  });

  it("is left alone on another seat's turn", async () => {
    await open(turnOf(1, 1));
    expect(document.title).toBe(BASE);
  });
});
