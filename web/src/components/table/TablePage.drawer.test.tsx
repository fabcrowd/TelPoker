import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { playerVaultAbi, type HandResultView, type PublicTableState } from "@telcoinpoker/shared";
import { encodeFunctionResult } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import { PHONE_QUERY, UPRIGHT_QUERY } from "../../lib/table/layout";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => {
  // An earlier vault, so that the cashier has its row to show to a session with a chain.
  process.env.NEXT_PUBLIC_EARLIER_VAULTS = "0x00000000000000000000000000000000000000e5";
  return { session: null as unknown, socket: null as unknown };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", () => ({ apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} }));
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

import { TablePage } from "./TablePage";

const noop = async (): Promise<void> => undefined;
const ADDRESS = "0x00000000000000000000000000000000000000d4";
const provider = { request: async () => null };
const seated: WalletSession = {
  provider, me: { address: ADDRESS, profile: { username: "alice", country: "NL", memberSince: "2026-01-01" } as never }, meLoaded: true, account: ADDRESS,
  chainOk: true, wallet: 5n, lobby: 5n, decision: "ready", sessionKey: ("0x" + "11".repeat(32)) as `0x${string}`, chain: null, error: null,
  networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop, ensureChain: async () => true, switchChain: noop, refresh: noop,
};
const unseated: WalletSession = { ...seated, me: { ...seated.me!, profile: { ...seated.me!.profile!, username: "carol" } } };
const result: HandResultView = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 0, bot: false, username: "alice", folded: false, hole: null, committed: "0", payout: "0" }] };

function socketOf(state: PublicTableState | null, extra: Partial<TableSocket> = {}): TableSocket {
  return { connected: true, attempts: 0, authed: true, proving: false, state, hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send: vi.fn(() => true), reconnect: vi.fn(), ...extra };
}

const byId = (id: string): HTMLElement => screen.getByTestId(id);
const openTab = (): string | null => (byId("table-drawer").dataset.open === "true" ? (screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? null) : null);
const later = (): void => act(() => void vi.advanceTimersByTime(100));
/** A real click also moves the focus to the button, which fireEvent does not. */
function press(id: string): void {
  byId(id).focus();
  fireEvent.click(byId(id));
  later();
}
async function show(): Promise<ReturnType<typeof render>> {
  const view = render(<TablePage tableId={1} />);
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  return view;
}

beforeEach(() => {
  vi.useFakeTimers();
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

describe("each control opens its own tab", () => {
  it("Cashier, settings, How this table works and the Receipt chip", async () => {
    mocks.socket = socketOf(tableState({ lastResult: result }), { result });
    await show();
    expect(openTab()).toBeNull();
    press("toggle-drawer");
    expect(openTab()).toBe("Cashier");
    press("open-settings");
    expect(openTab()).toBe("Settings");
    press("how-it-works");
    expect(openTab()).toBe("Help");
    press("receipt-chip");
    expect(openTab()).toBe("Receipt");
    expect(screen.queryByTestId("receipt-chip")).toBeNull();
  });

  it("puts each section under its tab", async () => {
    mocks.socket = socketOf(tableState({ lastResult: result }), { result });
    await show();
    const under = (id: string): string | undefined => byId(id).closest<HTMLElement>("[role=tabpanel]")?.dataset.testid;
    expect(under("cashier")).toBe("drawer-panel-cashier");
    expect(under("result-panel")).toBe("drawer-panel-receipt");
    expect(under("verify-deck")).toBe("drawer-panel-receipt");
    expect(under("settings")).toBe("drawer-panel-settings");
    expect(under("trust-note")).toBe("drawer-panel-help");
    for (const id of ["leave-direct", "force-exit"]) expect(under(id)).toBe("drawer-panel-help");
    // The ways out come before the reading matter.
    expect(byId("exits").compareDocumentPosition(byId("trust-note")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the Cashier button brings the cashier back from another tab, and closes the drawer only from the cashier", async () => {
    await show();
    press("open-settings");
    expect(byId("toggle-drawer").getAttribute("aria-expanded")).toBe("false");
    press("toggle-drawer");
    expect(openTab()).toBe("Cashier");
    expect(byId("toggle-drawer").getAttribute("aria-expanded")).toBe("true");
    press("toggle-drawer");
    expect(openTab()).toBeNull();
  });

  it("the Renew chip lands on the cashier from another tab", async () => {
    mocks.session = { ...seated, decision: "expired", sessionKey: null };
    await show();
    press("open-settings");
    press("key-chip");
    expect(openTab()).toBe("Cashier");
    expect(document.activeElement).toBe(byId("renew-session-key"));
  });

  it("the first-time prompt's button lands on the cashier's amount field from another remembered tab", async () => {
    mocks.session = { ...seated, decision: "first-time", sessionKey: null };
    await show();
    press("open-settings");
    press("drawer-close");
    press("prompt-open-cashier");
    expect(openTab()).toBe("Cashier");
    expect(document.activeElement).toBe(byId("add-tel-amount"));
  });

  it("on a phone the first deposit stays one tap away after the prompt is dismissed, and the keyboard does not cover its button", async () => {
    vi.stubGlobal("innerWidth", 390);
    mocks.session = { ...seated, me: unseated.me, wallet: 10n ** 21n, decision: "first-time", sessionKey: null };
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByTestId("session-key-prompt")).toBeNull();
    expect(document.body.textContent).not.toContain("Pick an empty seat");
    press("first-deposit-button");
    expect(openTab()).toBe("Cashier");
    expect(document.activeElement).toBe(byId("add-tel-button"));
    expect(byId("first-deposit-steps").textContent).toContain("confirm in your wallet");
  });

  it("offers Pick a seat from the cashier, but not while a buy-in is on its way", async () => {
    mocks.session = { ...unseated, lobby: 10n ** 21n };
    const view = await show();
    expect(byId("pick-seat-button")).toBeTruthy();
    view.unmount();
    mocks.socket = socketOf(tableState({ pending: [{ kind: "buyIn", username: "carol", seat: 2 }] as never }));
    await show();
    expect(screen.queryByTestId("pick-seat-button")).toBeNull();
  });

  it("shows no first-deposit bar once the key is ready", async () => {
    mocks.session = unseated;
    await show();
    expect(screen.queryByTestId("first-deposit-bar")).toBeNull();
  });

  it("tells a visitor how to get a cashier, and a player without a finished hand where the receipt will be", async () => {
    mocks.session = { ...seated, me: null, account: null, provider: null, decision: null, sessionKey: null };
    await show();
    expect(byId("drawer-panel-cashier").textContent).toContain("Sign in");
    expect(byId("drawer-panel-receipt").textContent).toContain("No receipt yet");
  });
});

describe("the hand kinds in the Help tab", () => {
  // Ac 6d in hand; Ah 6c Qh 2s 3c on the board: two pair.
  const hand = { handId: "9", stage: "betting" as const, buttonSeat: 0, street: 3, board: [38, 4, 36, 39, 1], pot: "0", betToMatch: "0", turn: null };
  const hole = { handId: "9", seat: 0, cards: [12, 17] as [number, number], salt: "0x00" as const };
  const marked = (): (string | undefined)[] => within(byId("hand-ranks")).queryAllByRole("listitem", { hidden: true }).filter((r) => r.getAttribute("aria-current") === "true").map((r) => r.querySelector("strong")?.textContent ?? "");

  it("marks the current hand, and the hand's name opens them", async () => {
    mocks.socket = socketOf(tableState({ hand }), { hole });
    await show();
    const scrolled = vi.fn();
    byId("hand-ranks").scrollIntoView = scrolled;
    const fold = byId("hand-ranks").querySelector("details")!;
    expect(fold.open).toBe(false);
    press("own-hand-name");
    expect(openTab()).toBe("Help");
    expect(scrolled).toHaveBeenCalled();
    expect(fold.open).toBe(true);
    expect(byId("hand-ranks").closest<HTMLElement>("[role=tabpanel]")?.dataset.testid).toBe("drawer-panel-help");
    expect(marked()).toEqual(["Two pair"]);
    // The ways out stay first, and the trust facts stay last.
    expect(byId("exits").compareDocumentPosition(byId("hand-ranks")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(byId("hand-ranks").compareDocumentPosition(byId("trust-note")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("marks nothing for cards of an earlier hand", async () => {
    mocks.socket = socketOf(tableState({ hand }), { hole: { ...hole, handId: "8" } });
    await show();
    press("how-it-works");
    fireEvent.click(byId("drawer-tab-help"));
    expect(marked()).toEqual([]);
  });

  it("marks nothing once I am out of the hand, as the action area names no hand then", async () => {
    const state = tableState({ hand });
    mocks.socket = socketOf({ ...state, seats: state.seats.map((s) => ({ ...s, inHand: false })) }, { hole });
    await show();
    expect(screen.queryByTestId("own-hand-name")).toBeNull();
    press("how-it-works");
    fireEvent.click(byId("drawer-tab-help"));
    expect(marked()).toEqual([]);
  });

  it("marks nothing without cards in hand", async () => {
    mocks.socket = socketOf(tableState({ hand }));
    await show();
    press("how-it-works");
    fireEvent.click(byId("drawer-tab-help"));
    expect(within(byId("hand-ranks")).getAllByRole("listitem")).toHaveLength(10);
    expect(marked()).toEqual([]);
    expect(screen.queryByTestId("hand-ranks-current")).toBeNull();
  });
});

describe("the invite in the Help tab", () => {
  afterEach(() => void Reflect.deleteProperty(navigator, "share"));

  it("follows the exits, and shares the link to this page's table", async () => {
    const share = vi.fn(async (_data: ShareData) => undefined);
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    await act(async () => {
      render(<TablePage tableId={3} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    press("how-it-works");
    expect(byId("invite-friend").closest<HTMLElement>("[role=tabpanel]")?.dataset.testid).toBe("drawer-panel-help");
    expect(byId("exits").compareDocumentPosition(byId("invite-friend")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => void fireEvent.click(byId("invite-friend")));
    await act(async () => void fireEvent.click(byId("invite-share")));
    expect(share.mock.calls[0]?.[0].url).toBe(`${window.location.origin}/table/3`);
  });

  it("says how many seats are free, and closes when my turn comes", async () => {
    const view = await show();
    press("how-it-works");
    press("invite-friend");
    expect(byId("invite-seats").textContent).toBe("1 seat is free now.");
    const turn = { seat: 0, seq: 1, deadlineMs: Date.now() + 30_000, legal: { fold: true, check: true, call: null, raiseMin: null, raiseMax: null } };
    mocks.socket = socketOf(tableState({ hand: { handId: "5", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn } }));
    await act(async () => {
      view.rerender(<TablePage tableId={1} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId("invite-panel")).toBeNull();
  });
});

describe("the invite on the table page", () => {
  const idle = tableState({ status: "running" });
  const wrongChain = (session: WalletSession): WalletSession => ({ ...session, chainOk: false });
  const upright = (): void => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("orientation: portrait"), addEventListener: () => undefined, removeEventListener: () => undefined }));
  };
  const freeLine = async (state: PublicTableState): Promise<string> => {
    mocks.session = unseated;
    mocks.socket = socketOf(state);
    await show();
    press("how-it-works");
    press("invite-friend");
    return byId("invite-seats").textContent ?? "";
  };

  it.each([
    ["a seated player between hands on a wide window", seated, false],
    ["a seated player between hands on an upright phone", seated, true],
    ["a signed-in spectator on a wide window", unseated, false],
    ["a signed-in spectator on an upright phone", unseated, true],
  ])("has the button in the action area for %s on the wrong network", async (_name, session, phone) => {
    if (phone) upright();
    mocks.session = wrongChain(session);
    mocks.socket = socketOf(idle);
    await show();
    expect(within(byId("action-band")).getAllByTestId("band-invite")).toHaveLength(1);
  });

  it.each([
    ["a wide window", false],
    ["an upright phone", true],
  ])("has no button in the action area for a signed-out visitor on %s", async (_name, phone) => {
    if (phone) upright();
    mocks.session = { ...seated, me: null, account: null, decision: null, sessionKey: null, chainOk: false };
    mocks.socket = socketOf(idle);
    await show();
    expect(screen.queryByTestId("band-invite")).toBeNull();
  });

  const BOT = { seat: 2, username: "bot_1", country: "NL", stack: "1", leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: true };
  const FULL = "The table is full; your friend can watch until a seat is free.";

  it.each<[string, Partial<PublicTableState>, string]>([
    ["nothing on the third", {}, "1 seat is free now."],
    ["a seat held for someone else", { holds: [{ seat: 2, username: "dave", untilMs: 9e12 }] }, FULL],
    ["a join on its way", { pending: [{ id: "1", kind: "buyIn", username: "dave", seat: 2, amount: "1" } as never] }, FULL],
    ["a join with no seat named yet", { pending: [{ id: "1", kind: "buyIn", username: "dave", seat: null, amount: "1" } as never] }, FULL],
    ["a seat kept for a bot", { bots: { max: 1, wanted: 1, seats: [2] } }, FULL],
    ["a bot whose seat can be taken", { seats: [...tableState().seats, BOT], claims: [] }, "1 seat is free now."],
  ])("counts the free seats with %s", async (_name, patch, line) => {
    expect(await freeLine(tableState(patch))).toBe(line);
  });

  it("says that a halted table is halted, and keeps the link", async () => {
    expect(await freeLine(tableState({ status: "halted" }))).toBe("This table is halted right now.");
    expect((byId("invite-link") as HTMLInputElement).value).toBe(`${window.location.origin}/table/1`);
  });

  it("offers none in the bar of a table that does not exist", async () => {
    mocks.socket = socketOf(null, { noticeCode: "UNKNOWN_TABLE" });
    await show();
    expect(screen.queryByTestId("topbar-invite")).toBeNull();
  });

  it("puts the focus on the action area when the button that opened the panel is gone", async () => {
    const view = await show();
    mocks.socket = socketOf(idle);
    await act(async () => void view.rerender(<TablePage tableId={1} />));
    press("band-invite");
    const turn = { seat: 0, seq: 1, deadlineMs: Date.now() + 30_000, legal: { fold: true, check: true, call: null, raiseMin: null, raiseMax: null } };
    mocks.socket = socketOf(tableState({ hand: { handId: "5", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn } }));
    await act(async () => {
      view.rerender(<TablePage tableId={1} />);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByTestId("invite-panel")).toBeNull();
    expect(screen.queryByTestId("band-invite-panel")).toBeNull();
    expect(document.activeElement).toBe(byId("action-band"));
  });
});

describe("the folds of the drawer", () => {
  const panel = (tab: string): HTMLElement => byId(`drawer-panel-${tab}`);

  it("the Help tab has the exits first and open, and the trust facts open and last", async () => {
    await show();
    const order = ["exits", "invite-friend", "hand-ranks", "trust-note"].map(byId);
    order.slice(1).forEach((el, i) => expect(order[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
    expect(panel("help").firstElementChild).toBe(byId("exits"));
    for (const id of ["exits", "trust-note"]) expect(byId(id).querySelector("details")).toBeNull();
    const folds = [...panel("help").querySelectorAll("details")];
    expect(folds.map((d) => [d.querySelector("summary")?.textContent, d.open])).toEqual([["Play with a friend", false], ["Which hand wins", false]]);
  });

  it("How this table works opens no fold, for its facts are not in one", async () => {
    await show();
    press("how-it-works");
    expect(byId("trust-note").closest("details")).toBeNull();
    expect(panel("help").querySelectorAll("details[open]")).toHaveLength(0);
  });

  it("keeps every control, balance, warning and banner out of every fold", async () => {
    const reader = { request: async () => encodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", result: 5n * 10n ** 18n }) };
    mocks.session = { ...seated, chain: { provider, reader, config: CONFIG, owner: ADDRESS } } as unknown as WalletSession;
    const state = tableState();
    mocks.socket = socketOf({ ...state, status: "halted", rules: { ...state.rules, handFee: "1000" } });
    await show();
    const ids = [
      "leave-table", "withdraw-button", "withdraw-amount", "add-tel-button", "add-tel-amount", "wallet-balance", "lobby-balance", "at-table-balance",
      "hand-fee-drawer", "buy-in-range", "exits", "leave-direct", "time-out-turn", "void-hand", "force-exit", "invite-friend",
      "trust-note", "testnet-banner", "table-halted", "earlier-vault-balance-0", "earlier-vault-withdraw-0",
    ];
    for (const id of ids) expect(byId(id).closest("details"), id).toBeNull();
  });
});

describe("closing", () => {
  it("returns the focus to the button that opened it, by the close button and by Escape", async () => {
    await show();
    press("open-settings");
    expect(document.activeElement).toBe(byId("drawer-tab-settings"));
    press("drawer-close");
    expect(openTab()).toBeNull();
    expect(document.activeElement).toBe(byId("open-settings"));
    press("how-it-works");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    later();
    expect(openTab()).toBeNull();
    expect(document.activeElement).toBe(byId("how-it-works"));
  });

  it("falls back to the Cashier button when the opener is gone", async () => {
    mocks.socket = socketOf(tableState({ lastResult: result }), { result });
    await show();
    press("receipt-chip");
    press("drawer-close");
    expect(document.activeElement).toBe(byId("toggle-drawer"));
  });
});

describe("a narrow screen", () => {
  beforeEach(() => vi.stubGlobal("innerWidth", 390));

  it("never opens the drawer by itself, not even for a player who still needs the cashier", async () => {
    mocks.session = unseated;
    const { rerender } = await show();
    expect(openTab()).toBeNull();
    mocks.socket = socketOf(tableState(), { result });
    rerender(<TablePage tableId={1} />);
    expect(openTab()).toBeNull();
  });

  it("closes when a docked drawer's window becomes narrow", async () => {
    vi.stubGlobal("innerWidth", 1800);
    await show();
    expect(openTab()).toBe("Cashier");
    vi.stubGlobal("innerWidth", 390);
    act(() => void window.dispatchEvent(new Event("resize")));
    expect(openTab()).toBeNull();
  });

  it("moves the account, the key and the balance into the drawer's head, and the menu reopens the last tab", async () => {
    await show();
    for (const id of ["key-chip", "topbar-lobby-balance", "header-account"]) expect(byId("table-drawer").contains(byId(id))).toBe(true);
    press("toggle-drawer");
    expect(byId("toggle-drawer").getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(byId("drawer-tab-help"));
    expect(byId("toggle-drawer").getAttribute("aria-expanded")).toBe("true");
    press("drawer-close");
    press("toggle-drawer");
    expect(openTab()).toBe("Help");
  });
});

describe("an upright phone's menu", () => {
  const turnOf = (seat: number): PublicTableState =>
    tableState({
      hand: {
        handId: "7", stage: "betting", buttonSeat: 1, street: 0, board: [], pot: "3000000000000000000", betToMatch: "2000000000000000000",
        actions: [{ seq: 1, seat: 1, street: 0, kind: "call", amount: "1000000000000000000", to: "2000000000000000000" }],
        turn: { seat, seq: 2, legal: { fold: true, check: false, call: "1000000000000000000", raiseMin: "4000000000000000000", raiseMax: "100000000000000000000" }, deadlineMs: Date.now() + 60_000 },
      } as never,
    });
  let view: { height: number; offsetTop: number; listeners: (() => void)[] };

  beforeEach(() => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === PHONE_QUERY || query === UPRIGHT_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("innerHeight", 844);
    view = { height: 844, offsetTop: 0, listeners: [] };
    vi.stubGlobal("visualViewport", { get height() { return view.height; }, offsetTop: 0, addEventListener: (_: string, on: () => void) => view.listeners.push(on), removeEventListener: () => undefined });
    mocks.socket = socketOf(turnOf(1));
  });

  it("keeps the account row in Settings and the link in Help, not at its top", async () => {
    await show();
    press("toggle-drawer");
    const under = (id: string): string | undefined => byId(id).closest<HTMLElement>("[role=tabpanel]")?.dataset.testid;
    for (const id of ["header-account", "key-chip", "topbar-lobby-balance", "mute-toggle"]) expect(under(id), id).toBe("drawer-panel-settings");
    expect(under("how-it-works")).toBe("drawer-panel-help");
  });

  it("keeps the warning of a key about to end at its top", async () => {
    mocks.session = { ...seated, keyExpiry: BigInt(Math.floor(Date.now() / 1000) + 600) };
    await show();
    press("toggle-drawer");
    expect(byId("key-chip").closest("[role=tabpanel]")).toBeNull();
    expect(byId("table-drawer").contains(byId("key-chip"))).toBe(true);
  });

  it("keeps a strip at its lower edge while a hand is on: the pot, the board, the last action or my turn, and no control", async () => {
    const onBoard = (seat: number): PublicTableState => {
      const state = turnOf(seat);
      return { ...state, hand: { ...state.hand!, board: [0, 14, 28] } };
    };
    mocks.socket = socketOf(onBoard(1));
    const { rerender } = await show();
    press("toggle-drawer");
    const strip = byId("drawer-strip");
    expect(strip.textContent).toContain("Pot");
    expect([...strip.querySelectorAll('[role="img"]')].map((e) => e.getAttribute("aria-label"))).toEqual(["two of clubs", "three of diamonds", "four of hearts"]);
    expect(strip.querySelectorAll("button, a, input")).toHaveLength(0);
    expect(byId("drawer-action").textContent).toBe("bob's turn");
    expect(byId("drawer-action").getAttribute("aria-live")).toBe("polite");
    mocks.socket = socketOf(onBoard(0));
    rerender(<TablePage tableId={1} />);
    later();
    expect(byId("drawer-action").textContent).toBe("Your turn");
    expect(openTab()).toBe("Cashier");
    // Between hands it is gone.
    mocks.socket = socketOf(tableState({ hand: null }));
    rerender(<TablePage tableId={1} />);
    later();
    expect(byId("drawer-strip").dataset.on).toBe("false");
    expect(byId("drawer-strip").textContent).toBe("");
  });

  it("always names who is to act, with the last action before it where there is room", async () => {
    await show();
    press("toggle-drawer");
    // 390 px wide: the turn alone.
    expect(byId("drawer-action").textContent).toBe("bob's turn");
    cleanup();
    vi.stubGlobal("innerWidth", 393);
    await show();
    press("toggle-drawer");
    expect(byId("drawer-action").textContent).toMatch(/^bob Call.* · bob's turn$/);
  });

  it("offers the invite panel as a sheet that is no dialog trap: Escape and a tap on the felt close it", async () => {
    await show();
    press("toggle-drawer");
    fireEvent.click(byId("drawer-tab-help"));
    press("invite-friend");
    const panel = byId("invite-panel");
    expect(panel.getAttribute("aria-modal")).toBeNull();
    expect(panel.contains(document.activeElement)).toBe(true);
    // Tab is left to the browser, so the focus may leave the panel.
    expect(fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true })).toBe(true);
    fireEvent.keyDown(document.body, { key: "Escape" });
    later();
    expect(screen.queryByTestId("invite-panel")).toBeNull();
    expect(document.activeElement).toBe(byId("invite-friend"));
    expect(openTab()).not.toBeNull();
    press("invite-friend");
    fireEvent.click(byId("table-view"));
    later();
    expect(screen.queryByTestId("invite-panel")).toBeNull();
  });

  it("closes on a tap on the bare felt and on Escape from outside, not on a tap on a control", async () => {
    mocks.socket = socketOf(tableState({ lastResult: result }), { result });
    await show();
    press("toggle-drawer");
    fireEvent.click(byId("receipt-chip"));
    later();
    expect(openTab()).toBe("Receipt");
    fireEvent.click(byId("table-view"));
    later();
    expect(openTab()).toBeNull();
    press("toggle-drawer");
    fireEvent.keyDown(document.body, { key: "Escape" });
    later();
    expect(openTab()).toBeNull();
    expect(document.activeElement).toBe(byId("toggle-drawer"));
  });

  it("ignores a tap on the controls for the first moment after they come in under an open menu", async () => {
    const socket = socketOf(turnOf(1));
    mocks.socket = socket;
    const { rerender } = await show();
    press("toggle-drawer");
    mocks.socket = { ...socket, state: turnOf(0) };
    rerender(<TablePage tableId={1} />);
    act(() => void vi.advanceTimersByTime(50));
    // A refused click is a cancelled one.
    expect(fireEvent.click(byId("act-fold"))).toBe(false);
    act(() => void vi.advanceTimersByTime(400));
    expect(fireEvent.click(byId("act-fold"))).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(openTab()).not.toBeNull();
  });

  it("with the keyboard up, puts my turn over the text field; a tap closes the keyboard and sends nothing", async () => {
    const socket = socketOf(turnOf(0));
    mocks.socket = socket;
    await show();
    press("toggle-drawer");
    const field = byId("add-tel-amount") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "12" } });
    act(() => field.focus());
    expect(screen.queryByTestId("turn-over-field")).toBeNull();
    view.height = 500;
    act(() => view.listeners.forEach((on) => on()));
    expect(byId("turn-over-field").textContent).toContain("Your turn");
    expect(document.activeElement).toBe(field);
    fireEvent.click(byId("turn-over-field"));
    later();
    expect(document.activeElement).not.toBe(field);
    expect(field.value).toBe("12");
    expect(socket.send).not.toHaveBeenCalled();
    expect(openTab()).toBe("Cashier");
  });
});

describe("the notes in the bar", () => {
  it("keeps the link and the connection in the bar, and says the testnet words in the drawer only", async () => {
    await show();
    const bar = byId("top-bar");
    for (const id of ["how-it-works", "connection-state"]) expect(bar.contains(byId(id))).toBe(true);
    expect(bar.textContent).not.toContain("no value");
    expect(byId("table-drawer").contains(byId("testnet-banner"))).toBe(true);
    expect(byId("testnet-banner").textContent).toBe("Adiri testnet. Test TEL has no value.");
    expect(byId("connection-state").dataset.state).toBe("ready");
    expect(byId("connection-state").title).toBe("Connected to the table. Wallet connected and session key proven.");
    expect(byId("connection-state").textContent).toBe("Connected");
  });
});

describe("the mute control", () => {
  beforeEach(() => localStorage.clear());
  const pressed = (): string | null => byId("mute-toggle").getAttribute("aria-pressed");

  it("sits in the bar beside settings, starts muted because sound is off, and works by click and by the M key", async () => {
    await show();
    expect(byId("mute-toggle").nextElementSibling).toBe(byId("open-settings"));
    expect(pressed()).toBe("true");
    fireEvent.click(byId("mute-toggle"));
    expect(pressed()).toBe("false");
    fireEvent.keyDown(window, { key: "m" });
    expect(pressed()).toBe("true");
  });

  it("moves into the drawer's head on a narrow screen", async () => {
    vi.stubGlobal("innerWidth", 390);
    await show();
    expect(byId("table-drawer").contains(byId("mute-toggle"))).toBe(true);
    expect(byId("top-bar").contains(byId("mute-toggle"))).toBe(false);
  });

  it("is lifted by turning Sound on in the settings, so a muted player hears the table", async () => {
    localStorage.setItem("tp-table-settings", JSON.stringify({ sound: false, muted: true }));
    await show();
    expect(pressed()).toBe("true");
    fireEvent.click(within(screen.getByRole("group", { name: "Sound", hidden: true })).getByText("On"));
    expect(pressed()).toBe("false");
    expect(JSON.parse(localStorage.getItem("tp-table-settings") ?? "{}")).toMatchObject({ sound: true, muted: false });
  });
});
