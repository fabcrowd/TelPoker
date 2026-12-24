import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const session: WalletSession = {
  provider: null, me: null, meLoaded: true, account: null, chainOk: false, wallet: null, lobby: null, decision: "ready",
  sessionKey: null, chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined,
  signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const socket = (authed: boolean, noticeSeq: number): TableSocket => ({
  connected: true, attempts: 0, authed, proving: false, state: tableState(), hole: null, result: null,
  notice: "Prove your session key first.", noticeCode: "NOT_AUTHENTICATED", noticeSeq, send: vi.fn(() => true), reconnect: vi.fn(),
});

beforeEach(() => {
  mocks.session = session;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("takes the session key notice off the screen when the socket reports the key proven, and shows a later one", () => {
  mocks.socket = socket(false, 1);
  const { rerender } = render(<TablePage tableId={1} />);
  expect(screen.getByTestId("table-notice").textContent).toContain("Prove your session key first.");
  mocks.socket = socket(true, 1);
  rerender(<TablePage tableId={1} />);
  expect(screen.queryByTestId("table-notice")).toBeNull();
  mocks.socket = socket(true, 2);
  rerender(<TablePage tableId={1} />);
  expect(screen.getByTestId("table-notice").textContent).toContain("Prove your session key first.");
});
