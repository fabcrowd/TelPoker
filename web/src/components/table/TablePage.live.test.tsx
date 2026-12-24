import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown, liveRenders: 0, api: vi.fn(), verify: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: (p: { href: string; children: unknown }) => <a href={p.href}>{p.children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: mocks.api, ApiError: class extends Error {} }));
// The chat asks the API too, and these tests count the calls for the table config.
vi.mock("../../lib/chat/useChat", () => ({ useChat: () => ({ phase: "off", messages: [] }) }));
// LiveTable calls this hook exactly once per render, so it doubles as the render counter.
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => (mocks.liveRenders++, mocks.session) }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));
vi.mock("../../lib/table/verifyDeck", () => ({ verifyDeckOnChain: mocks.verify }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const KEY = ("0x" + "11".repeat(32)) as `0x${string}`;
const sentMethods: string[] = [];
const provider = {
  request: async ({ method }: { method: string }) => (void sentMethods.push(method), method === "eth_chainId" ? "0x7e1" : method === "eth_getCode" ? "0x6080" : "0x" + "ab".repeat(32)),
};
const seated: WalletSession = {
  provider, me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never }, meLoaded: true, account: ADDRESS,
  chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: KEY, chain: { provider, reader: provider, config: CONFIG }, error: null,
  networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const noKey: WalletSession = { ...seated, decision: "expired", sessionKey: null };
const unseated: WalletSession = { ...seated, me: { ...seated.me!, profile: { ...seated.me!.profile!, username: "carol" } } };

function socketOf(state: PublicTableState | null, extra: Partial<TableSocket> = {}): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn(), ...extra };
}
const resultOf = (handId: string): HandResultView => ({ handId, voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 0, bot: false, username: "alice", folded: false, hole: null, committed: "0", payout: "0" }] });
const legal = { fold: true, check: true, call: null, raiseMin: null, raiseMax: null };
const myTurn = (): PublicTableState =>
  tableState({ hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: { seat: 0, seq: 1, legal, deadlineMs: Date.now() + 30_000 } } });

const expanded = (): string | null => screen.getByTestId("toggle-drawer").getAttribute("aria-expanded");
const settle = async (): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sentMethods.length = 0;
  mocks.api.mockReset().mockImplementation(async () => ({ data: CONFIG, meta: undefined }));
  mocks.verify.mockReset().mockImplementation(async () => ({ ok: true, message: "The deck matches." }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal("innerWidth", 1280);
  mocks.session = seated;
  mocks.socket = socketOf(tableState());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a transaction sent before a reload", () => {
  it("is listed again once the page has mounted", async () => {
    const stored = { hash: `0x${"ab".repeat(32)}`, label: "Add TEL", chainId: CONFIG.chainId, account: ADDRESS, sentAt: Date.now() };
    localStorage.setItem(`tp-pending-tx:${CONFIG.chainId}:${ADDRESS}`, JSON.stringify([stored]));
    mocks.session = { ...seated, provider: { request: async () => null } };
    render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("drawer-tab-receipt"));
    expect(screen.getByTestId("tx-row").textContent).toContain("Add TEL");
  });
});

describe("the receipt", () => {
  it("does not carry a deck verdict over to the next hand", async () => {
    mocks.socket = socketOf(tableState(), { result: resultOf("1") });
    const { rerender } = render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("verify-deck"));
    await settle();
    expect(screen.getByTestId("verify-result").textContent).toBe("The deck matches.");
    mocks.socket = socketOf(tableState(), { result: resultOf("2") });
    rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("result-panel").dataset.hand).toBe("2");
    expect(screen.queryByTestId("verify-result")).toBeNull();
  });

  it("does not open the drawer over the action band on a narrow screen when a hand ends", async () => {
    vi.stubGlobal("innerWidth", 800);
    const { rerender } = render(<TablePage tableId={1} />);
    await settle();
    expect(expanded()).toBe("false");
    mocks.socket = socketOf(tableState(), { result: resultOf("1") });
    rerender(<TablePage tableId={1} />);
    expect(expanded()).toBe("false");
    expect(screen.getByTestId("receipt-chip")).toBeTruthy();
  });
});

describe("leaving and sitting are shown only once the request was sent", () => {
  it("Leave table with no working key shows no Leaving flag and offers the wallet exit, which sends its transaction", async () => {
    mocks.session = noKey;
    render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("leave-table"));
    await settle();
    expect(screen.getByTestId("seat-0").textContent).not.toContain("Leaving");
    expect(screen.getByTestId("table-notice").textContent).toContain("Your session key is not active.");
    const button = screen.getByTestId("notice-leave-direct") as HTMLButtonElement;
    expect(button.textContent).toBe("Leave from my wallet");
    fireEvent.click(button);
    await settle();
    expect(sentMethods).toContain("eth_sendTransaction");
  });

  it("offers the wallet exit on a halted table too", async () => {
    mocks.session = noKey;
    mocks.socket = socketOf(tableState({ status: "halted", haltReason: "x" }));
    render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("leave-table"));
    await settle();
    expect(screen.getByTestId("table-halted").contains(screen.getByTestId("notice-leave-direct"))).toBe(true);
  });

  it("shows Leaving once the request went out, and a repeated identical refusal ends it", async () => {
    vi.useRealTimers();
    const refused = { notice: "Not now.", noticeCode: null };
    mocks.socket = socketOf(tableState(), { ...refused, noticeSeq: 1 });
    const { rerender } = render(<TablePage tableId={1} />);
    await vi.waitFor(() => expect(mocks.api).toHaveBeenCalled());
    await act(async () => undefined);
    fireEvent.click(screen.getByTestId("leave-table"));
    await vi.waitFor(() => expect(screen.getByTestId("seat-0").textContent).toContain("Leaving"));
    mocks.socket = socketOf(tableState(), { ...refused, noticeSeq: 2 });
    rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("seat-0").textContent).not.toContain("Leaving");
  });

  it("a sit on a closed connection shows no Sitting flag", async () => {
    vi.useRealTimers();
    mocks.session = unseated;
    mocks.socket = socketOf(tableState(), { send: () => false });
    render(<TablePage tableId={1} />);
    await vi.waitFor(() => expect(mocks.api).toHaveBeenCalled());
    await act(async () => undefined);
    fireEvent.click(screen.getByTestId("sit-here-2"));
    fireEvent.click(screen.getByTestId("sit-confirm"));
    await vi.waitFor(() => expect(screen.getByTestId("table-notice").textContent).toContain("Not connected to the table."));
    expect(screen.queryByTestId("seat-2-sitting")).toBeNull();
  });
});

describe("local notices", () => {
  it("give way to a server notice that arrives later", async () => {
    mocks.session = noKey;
    const { rerender } = render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("leave-table"));
    await settle();
    mocks.socket = socketOf(tableState(), { notice: "The table refused that.", noticeSeq: 1 });
    rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("table-notice").textContent).toContain("The table refused that.");
  });
});

const configReads = (): number => mocks.api.mock.calls.filter(([path]) => path !== "/api/faucet").length;
describe("the table config", () => {
  it("is retried by itself with a backoff, and the error goes away", async () => {
    mocks.api.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
    render(<TablePage tableId={1} />);
    await settle();
    expect(screen.getByTestId("connection-card").textContent).toContain("The table service is not reachable right now.");
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(configReads()).toBe(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(configReads()).toBe(2);
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(configReads()).toBe(3);
    expect(screen.queryByTestId("connection-card")).toBeNull();
    expect(screen.getByTestId("cashier")).toBeTruthy();
  });

  it("is loaded again at once by Try again", async () => {
    mocks.api.mockRejectedValueOnce(new Error("down"));
    render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(configReads()).toBe(2);
    expect(screen.queryByTestId("connection-card")).toBeNull();
  });
});

describe("connection states", () => {
  it("shows no card while connected", async () => {
    render(<TablePage tableId={1} />);
    await settle();
    expect(screen.queryByTestId("connection-card")).toBeNull();
  });

  it("covers a seated player's table while reconnecting, says where the chips are, and keeps every way out enabled", async () => {
    mocks.socket = socketOf(myTurn(), { connected: false, attempts: 1, send: () => false });
    render(<TablePage tableId={1} />);
    await settle();
    const card = screen.getByTestId("connection-card");
    expect(card.dataset.phase).toBe("reconnecting");
    expect(card.textContent).toContain("Reconnecting. Your chips are in the table contract.");
    expect(card.textContent).not.toMatch(/paus/i);
    for (const id of ["leave-table", "leave-direct"]) expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(false);
  });

  it("takes no table action while disconnected", async () => {
    mocks.socket = socketOf(myTurn(), { connected: false, attempts: 1, send: () => false });
    render(<TablePage tableId={1} />);
    await settle();
    expect((screen.getByTestId("act-check") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId("act-blocked").textContent).toBe("Reconnecting to the table...");
  });

  it("refuses a table action with a visible reason when the send finds the connection closed", async () => {
    vi.useRealTimers();
    mocks.socket = socketOf(myTurn(), { send: () => false });
    render(<TablePage tableId={1} />);
    await vi.waitFor(() => expect(mocks.api).toHaveBeenCalled());
    await act(async () => undefined);
    fireEvent.click(screen.getByTestId("act-check"));
    await vi.waitFor(() => expect(screen.getByTestId("table-notice").textContent).toContain("Not connected to the table. Nothing was sent."));
  });

  it("says connecting before the first state, and failed with Try again after several attempts", async () => {
    const reconnect = vi.fn();
    mocks.socket = socketOf(null, { connected: false });
    const { rerender } = render(<TablePage tableId={1} />);
    await settle();
    expect(screen.getByTestId("connection-card").dataset.phase).toBe("connecting");
    mocks.socket = socketOf(tableState(), { connected: false, attempts: 5, reconnect });
    rerender(<TablePage tableId={1} />);
    expect(screen.getByTestId("connection-card").dataset.phase).toBe("failed");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reconnect).toHaveBeenCalledTimes(1);
  });
});

describe("How this table works", () => {
  it("is always visible and opens the drawer at the trust facts", async () => {
    render(<TablePage tableId={1} />);
    await settle();
    expect(expanded()).toBe("false");
    const scrolled = vi.fn();
    screen.getByTestId("trust-note").scrollIntoView = scrolled;
    fireEvent.click(screen.getByRole("button", { name: "How this table works" }));
    expect(screen.getByTestId("table-drawer").dataset.open).toBe("true");
    expect(screen.getByTestId("drawer-tab-help").getAttribute("aria-selected")).toBe("true");
    act(() => void vi.advanceTimersByTime(100));
    expect(scrolled).toHaveBeenCalled();
  });
});

describe("the key prompt", () => {
  it("is hidden while the drawer is open on the cashier, and comes back when the drawer closes", async () => {
    mocks.session = noKey;
    render(<TablePage tableId={1} />);
    await settle();
    expect(screen.getByTestId("session-key-prompt").style.display).not.toBe("none");
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    expect(screen.getByTestId("session-key-prompt").style.display).toBe("none");
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    expect(screen.getByTestId("session-key-prompt").style.display).not.toBe("none");
  });

  it("the Renew chip leads to the cashier's own button while the prompt is hidden", async () => {
    mocks.session = noKey;
    render(<TablePage tableId={1} />);
    await settle();
    fireEvent.click(screen.getByTestId("toggle-drawer"));
    fireEvent.click(screen.getByTestId("key-chip"));
    act(() => void vi.advanceTimersByTime(100));
    expect(document.activeElement).toBe(screen.getByTestId("renew-session-key"));
  });

  it("takes focus when it opens and closes on Escape", async () => {
    mocks.session = noKey;
    render(<TablePage tableId={1} />);
    await settle();
    const prompt = screen.getByTestId("session-key-prompt");
    expect(document.activeElement).toBe(prompt);
    fireEvent.keyDown(prompt, { key: "Escape" });
    expect(screen.queryByTestId("session-key-prompt")).toBeNull();
  });
});

describe("rendering", () => {
  it("does not re-render LiveTable on a clock tick, while the turn clock still counts down", async () => {
    mocks.socket = socketOf(myTurn());
    render(<TablePage tableId={1} />);
    await settle();
    const before = mocks.liveRenders;
    expect(screen.getByTestId("turn-indicator").textContent).toContain("30s left");
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByTestId("turn-indicator").textContent).toContain("27s left");
    expect(mocks.liveRenders).toBe(before);
  });
});
