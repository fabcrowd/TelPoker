import { cleanup, render, screen } from "@testing-library/react";
import type { HandStage, PublicSeatView, PublicTableState, TurnView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, replace: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const session: WalletSession = {
  provider: { request: async () => null },
  me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never },
  account: ADDRESS, chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: ("0x" + "11".repeat(32)) as `0x${string}`,
  meLoaded: true, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};

const E = 10n ** 18n;
const wei = (n: bigint): string => (n * E).toString();
const seat = (n: number, over: Partial<PublicSeatView> = {}): PublicSeatView => ({
  seat: n, username: n === 0 ? "alice" : `p${n}`, country: "NL", stack: wei(100n), leaving: false, inHand: true, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false, ...over,
});

const turns: (TurnView["legal"] | null)[] = [
  null,
  { fold: true, check: true, call: null, raiseMin: wei(2n), raiseMax: wei(100n) },
  { fold: true, check: false, call: wei(2n), raiseMin: wei(4n), raiseMax: wei(100n) },
  { fold: true, check: false, call: wei(100n), raiseMin: null, raiseMax: null },
  { fold: true, check: false, call: wei(5n), raiseMin: wei(100n), raiseMax: wei(100n) },
  { fold: true, check: true, call: null, raiseMin: null, raiseMax: null },
];
const stages: HandStage[] = ["opening", "seeds", "dealing", "betting", "settling"];
const boards = [[], [0, 14, 27], [0, 14, 27, 40], [0, 14, 27, 40, 51]];
const seatSets: PublicSeatView[][] = [
  [seat(0), seat(1)],
  [seat(0, { allIn: true, stack: "0", streetBet: wei(100n) }), seat(1, { folded: true }), seat(2, { leaving: true })],
  [seat(0, { leaving: true }), seat(2), seat(3, { allIn: true, stack: "0" }), seat(4), seat(5, { folded: true })],
  [seat(1), seat(2)],
];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function states(): PublicTableState[] {
  const out: PublicTableState[] = [];
  for (const seats of seatSets) {
    for (const stage of stages) {
      for (const legal of turns) {
        for (const board of boards) {
          const turn: TurnView | null = legal ? { seat: seats[0]?.seat ?? 0, seq: 3, legal, deadlineMs: Date.now() - 5000 } : null;
          out.push(tableState({ seats, hand: { handId: "77", stage, buttonSeat: 0, street: board.length === 0 ? 0 : board.length - 2, board, pot: wei(7n), betToMatch: wei(2n), turn } }));
        }
      }
    }
  }
  return out;
}

describe("TablePage never goes blank", () => {
  it("renders every hand state with the hand number, the pot and the turn line on the page", () => {
    for (const state of states()) {
      mocks.session = session;
      mocks.socket = { connected: true, authed: true, proving: false, state, hole: { handId: "77", cards: [3, 30] }, result: null, notice: null, noticeCode: null, send: vi.fn(), reconnect: vi.fn() };
      render(<TablePage tableId={1} />);
      expect(screen.getByTestId("hand-number").textContent).toBe("77");
      expect(screen.getByTestId("pot")).toBeTruthy();
      expect(screen.getByTestId("turn-indicator")).toBeTruthy();
      cleanup();
    }
  }, 60000);

  it("shows the hand number as none between hands, with and without a result", () => {
    for (const lastResult of [null, undefined]) {
      mocks.session = session;
      mocks.socket = { connected: true, authed: true, proving: false, state: tableState({ lastResult: lastResult ?? null }), hole: null, result: null, notice: null, noticeCode: null, send: vi.fn(), reconnect: vi.fn() };
      render(<TablePage tableId={1} />);
      expect(screen.getByTestId("hand-number").textContent).toBe("none");
      cleanup();
    }
  });
});
