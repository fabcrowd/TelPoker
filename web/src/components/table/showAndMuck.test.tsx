import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, trackState, withoutFreshStreets } from "../../lib/table/actionLog";
import { winningCards } from "../../lib/table/bestFive";
import { tableState } from "../../lib/table/fixtures";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { resultLines } from "../../lib/table/resultLines";
import { runoutPlan } from "../../lib/table/runout";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { holeDealt } from "../../lib/table/shownCards";
import { sound } from "../../lib/table/sound";
import { useHeldTable } from "../../lib/table/useHeldTable";
import { ResultPanel } from "./ResultPanel";
import { ShowCards, useAutoMuck, useAutoShow } from "./ShowCards";
import { Stage, type StageProps } from "./Stage";
import { TablePage } from "./TablePage";
import type { TableSocket } from "../../lib/table/useTableSocket";
import type { WalletSession } from "../../lib/table/useWalletSession";

const mocks = vi.hoisted(() => ({ session: null as unknown, socket: null as unknown }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => undefined }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => <a href={href} {...rest}>{children as never}</a> }));
vi.mock("../../lib/api", async () => {
  const { CONFIG } = await import("../../lib/table/fixtures");
  return { apiRequest: async () => ({ data: CONFIG, meta: undefined }), ApiError: class extends Error {} };
});
vi.mock("../../lib/table/useWalletSession", () => ({ useWalletSession: () => mocks.session }));
vi.mock("../../lib/table/useTableSocket", () => ({ useTableSocket: () => mocks.socket }));

type Shown = [boolean, boolean];
const w = (n: number): string => (BigInt(n) * 10n ** 18n).toString();
const BOARD = [0, 14, 28, 42, 7];
const ALICE: [number, number] = [12, 25];
const BOB: [number, number] = [3, 30];

/** Alice (seat 0) wins, bob (seat 1) went to the showdown with her. */
const resultOf = (alice?: Shown, bob?: Shown, over: Partial<HandResultView> = {}): HandResultView => ({
  handId: "4", voided: false, board: BOARD, rake: "0", uncalled: "0",
  seats: [
    { seat: 0, bot: false, username: "alice", folded: false, hole: ALICE, committed: w(2), payout: w(4), ...(alice ? { shown: alice } : {}) },
    { seat: 1, bot: false, username: "bob", folded: false, hole: BOB, committed: w(2), payout: "0", ...(bob ? { shown: bob } : {}) },
  ],
  ...over,
});
const handOf = (over: Partial<NonNullable<PublicTableState["hand"]>> = {}): NonNullable<PublicTableState["hand"]> =>
  ({ handId: "4", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(4), betToMatch: "0", turn: null, ...over });
const stageProps: Omit<StageProps, "state" | "result"> = { mySeat: null, hole: null, commitment: null, canSit: false, settings: DEFAULT_SETTINGS, layoutName: "land", nowMs: 0, onSit: vi.fn() };
const openCards = (seat: number): number[] => [...document.querySelectorAll(`[data-testid="seat-${seat}-cards"] [data-card]`)].map((c) => Number(c.getAttribute("data-card")));
const backsAt = (seat: number): number => document.querySelectorAll(`[data-testid="seat-${seat}-cards"] .tp-card.back`).length;
const allInSeats = (holes: boolean): PublicTableState["seats"] => tableState().seats.map((s) => ({ ...s, allIn: true, ...(holes ? { hole: s.seat === 0 ? ALICE : BOB } : {}) }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  forceReducedMotion(false);
  setMotionMode("normal");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  forceReducedMotion(null);
});

describe("the hands at the seats", () => {
  it("lie face up in an all-in before the settle, marked with their hand", () => {
    render(<Stage {...stageProps} state={tableState({ hand: handOf({ board: BOARD }), seats: allInSeats(true) })} result={null} />);
    expect(openCards(0)).toEqual(ALICE);
    expect(openCards(1)).toEqual(BOB);
    expect(document.querySelector('[data-testid="seat-1-cards"] [data-card]')?.getAttribute("data-revealed-hand")).toBe("4");
  });

  it("stay down when the player mucks, and say so for a beaten hand", () => {
    render(<Stage {...stageProps} state={tableState({ hand: handOf({ board: BOARD }) })} result={resultOf([true, true], [false, false])} />);
    expect(openCards(0)).toEqual(ALICE);
    expect(openCards(1)).toEqual([]);
    expect(screen.getByTestId("seat-1-mucked").textContent).toBe("Mucked");
  });

  it("lie next to the final board, also when the last street arrived together with the result", () => {
    render(<Stage {...stageProps} state={tableState({ hand: handOf({ board: [] }) })} result={resultOf([true, true], [true, true])} />);
    expect(screen.getByTestId("board").querySelectorAll("[data-card]")).toHaveLength(5);
  });

  it("show one card and keep the other face down", () => {
    render(<Stage {...stageProps} state={tableState({ hand: handOf({ board: BOARD }) })} result={resultOf([true, true], [false, true])} />);
    expect(openCards(1)).toEqual([BOB[1]]);
    expect(backsAt(1)).toBe(1);
  });

  it("show every hand that did not fold on a server without muck and show", () => {
    render(<Stage {...stageProps} state={tableState({ hand: handOf({ board: BOARD }) })} result={resultOf()} />);
    expect(openCards(1)).toEqual(BOB);
  });

  it("have no backs before the hole cards are dealt", () => {
    const { rerender } = render(<Stage {...stageProps} state={tableState({ hand: handOf({ stage: "seeds", actions: [] }) })} result={null} />);
    expect(backsAt(1)).toBe(0);
    rerender(<Stage {...stageProps} state={tableState({ hand: handOf() })} result={null} />);
    expect(backsAt(1)).toBe(2);
  });

  it("include my own when the blinds put a player all in, though the hand never had a betting turn", () => {
    const hole = { handId: "4", seat: 0, cards: ALICE, salt: "0x00" as const };
    render(<Stage {...stageProps} mySeat={0} hole={hole} state={tableState({ hand: handOf({ stage: "dealing", board: BOARD, street: 3, actions: [] }), seats: allInSeats(true) })} result={null} />);
    expect(document.querySelectorAll('[data-testid="own-hole"] [data-card]')).toHaveLength(2);
    expect(openCards(1)).toEqual(BOB);
    // The confirmed blinds say that the cards are dealt, one state before the board.
    const blind = { seq: -2, seat: 1, kind: "smallBlind" as const, amount: w(1), to: w(1), street: 0 };
    expect(holeDealt(handOf({ stage: "dealing", actions: [blind] }))).toBe(true);
    expect(holeDealt(handOf({ stage: "dealing", actions: [] }))).toBe(false);
  });
});

describe("a mucked winner", () => {
  it("is not given away by the result line or by lit cards", () => {
    expect(resultLines(resultOf([false, false]), null)).toEqual([expect.not.stringContaining("with")]);
    expect(resultLines(resultOf([true, true]), null)).toEqual([expect.stringContaining("with")]);
    expect(winningCards(resultOf([false, false]))).toBeNull();
    expect(winningCards(resultOf([true, true]))).not.toBeNull();
  });

  it("stays face down on the receipt until the reader asks for every card", () => {
    render(<ResultPanel result={resultOf([false, false], [false, false])} mySeat={1} onVerify={null} />);
    const cards = (seat: number): number => screen.getByTestId(`result-seat-${seat}`).querySelectorAll("[data-card]").length;
    expect(cards(0)).toBe(0);
    expect(cards(1)).toBe(2); // my own hand
    fireEvent.click(screen.getByTestId("show-all-cards"));
    expect(cards(0)).toBe(2);
  });
});

describe("my choice after a hand", () => {
  it("offers both cards, each card, and muck, and sends what was pressed", () => {
    const onShow = vi.fn();
    const { rerender } = render(<ShowCards result={resultOf([false, false])} mySeat={0} mode="ask" onShow={onShow} />);
    fireEvent.click(screen.getByRole("button", { name: "Show the ace of diamonds" }));
    expect(onShow).toHaveBeenLastCalledWith("4", [false, true]);
    fireEvent.click(screen.getByTestId("show-both"));
    expect(onShow).toHaveBeenLastCalledWith("4", [true, true]);
    // One card lies open: only the other one is left to show.
    rerender(<ShowCards result={resultOf([false, true])} mySeat={0} mode="ask" onShow={onShow} />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Show the ace of clubs"]);
    rerender(<ShowCards result={resultOf([true, true])} mySeat={0} mode="ask" onShow={onShow} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("says that it mucked, and never asks a player who always mucks", () => {
    const onShow = vi.fn();
    render(<ShowCards result={resultOf([false, false])} mySeat={0} mode="ask" onShow={onShow} />);
    fireEvent.click(screen.getByTestId("muck"));
    expect(screen.getByTestId("cards-mucked")).toBeTruthy();
    expect(onShow.mock.calls).toEqual([["4", [false, false]]]);
    cleanup();
    onShow.mockClear();
    render(<ShowCards result={resultOf([false, false])} mySeat={0} mode="muck" onShow={onShow} />);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(onShow).not.toHaveBeenCalled();
  });

  it("tells the table once per hand with Always muck, but not for a folded hand", () => {
    const onShow = vi.fn();
    const open = resultOf([false, false]);
    const { rerender } = renderHook(({ r }) => useAutoMuck(r, 0, true, onShow), { initialProps: { r: open } });
    rerender({ r: { ...open } });
    expect(onShow.mock.calls).toEqual([["4", [false, false]]]);
    rerender({ r: { ...open, handId: "5", seats: open.seats.map((s) => ({ ...s, folded: true })) } });
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("asks no question of a folded hand: it can still be shown, with no bar", () => {
    const folded = resultOf([false, false]);
    render(<ShowCards result={{ ...folded, seats: folded.seats.map((s) => ({ ...s, folded: true })) }} mySeat={0} mode="ask" onShow={vi.fn()} />);
    expect(screen.getByTestId("show-both")).toBeTruthy();
    expect(screen.queryByTestId("choice-bar")).toBeNull();
  });

  it("draws a shrinking bar only while the choice is open and asked for", () => {
    const { rerender } = render(<ShowCards result={resultOf([false, false])} mySeat={0} mode="ask" onShow={vi.fn()} />);
    expect(screen.getByTestId("choice-bar").style.getPropertyValue("--turn-ms")).toBe("7000ms");
    rerender(<ShowCards result={resultOf([false, true])} mySeat={0} mode="ask" onShow={vi.fn()} />);
    expect(screen.queryByTestId("choice-bar")).toBeNull();
  });

  it("offers nothing on a server that has no muck and show", () => {
    const { container } = render(<ShowCards result={resultOf()} mySeat={0} mode="ask" onShow={vi.fn()} />);
    expect(container.innerHTML).toBe("");
  });

  it("shows by itself once per hand with Always show, but not a folded hand", () => {
    const onShow = vi.fn();
    const mucked = resultOf([false, false]);
    const { rerender } = renderHook(({ r, on }) => useAutoShow(r, 0, on, onShow), { initialProps: { r: mucked, on: false } });
    expect(onShow).not.toHaveBeenCalled();
    rerender({ r: mucked, on: true });
    rerender({ r: { ...mucked }, on: true });
    expect(onShow.mock.calls).toEqual([["4", [true, true]]]);
    rerender({ r: { ...mucked, handId: "5", seats: mucked.seats.map((s) => ({ ...s, folded: true })) }, on: true });
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("tries Always show again when the message could not be sent", () => {
    const onShow = vi.fn(() => false);
    const mucked = resultOf([false, false]);
    const { rerender } = renderHook(({ r }) => useAutoShow(r, 0, true, onShow), { initialProps: { r: mucked } });
    rerender({ r: { ...mucked } });
    expect(onShow).toHaveBeenCalledTimes(2);
  });
});

describe("the last hand's result and whoever sits at its seats now", () => {
  const send = vi.fn((_message: object) => true);
  const ADDRESS = "0x00000000000000000000000000000000000000d4";
  const noop = async (): Promise<void> => undefined;
  const session: WalletSession = {
    provider: { request: async () => null }, me: { address: ADDRESS, profile: { username: "me", country: "NL", memberSince: "2026-01-01" } as never },
    meLoaded: true, account: ADDRESS, chainOk: true, wallet: 5n, lobby: 0n, decision: "ready", sessionKey: `0x${"11".repeat(32)}`,
    chain: null, error: null, networkName: "Telcoin Adiri Testnet", wallets: [], chooseWallet: () => undefined, signIn: noop,
    ensureChain: async () => true, switchChain: noop, refresh: noop,
  };
  const [alice, bob] = tableState().seats;
  const seat = (n: number, username: string): PublicTableState["seats"][number] => ({ ...bob!, seat: n, username, inHand: false, streetBet: "0", committed: "0" });
  /** botty (seat 1) won the hand that alice (seat 0) lost; botty has left since. */
  const last = (shown: Shown): HandResultView => ({
    handId: "4", voided: false, board: BOARD, rake: "0", uncalled: "0",
    seats: [
      { seat: 0, bot: false, username: "alice", folded: false, hole: ALICE, committed: w(2), payout: "0", shown: [false, false] },
      { seat: 1, bot: true, username: "botty", folded: false, hole: BOB, committed: w(2), payout: w(4), shown },
    ],
  });
  async function show(seats: PublicTableState["seats"], result: HandResultView): Promise<void> {
    mocks.session = session;
    mocks.socket = { connected: true, attempts: 0, authed: true, proving: false, state: tableState({ seats, hand: null, lastResult: result }), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn() } satisfies TableSocket;
    render(<TablePage tableId={1} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  }
  const plate = (n: number): string => screen.getByTestId(`seat-${n}`).textContent!;
  const lines = (): string => [screen.getByTestId("result-line"), screen.getByTestId("action-band"), screen.getByTestId("event-region")].map((e) => e.textContent).join(" | ");

  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }));
    vi.stubGlobal("innerWidth", 1280);
    localStorage.clear();
    send.mockClear();
  });

  it("gives none of it to me when I took the winner's seat", async () => {
    localStorage.setItem("tp-table-settings", JSON.stringify({ afterHand: "show" }));
    await show([alice!, seat(1, "me")], last([false, false]));
    expect(screen.queryByTestId("show-cards")).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(lines()).toContain("botty");
    expect(lines()).not.toMatch(/You (win|won)/);
    expect(plate(1)).not.toContain("Won");
  });

  it("gives a newcomer at another seat no tag, mark or cards either", async () => {
    await show([seat(0, "me"), seat(1, "carl")], last([true, true]));
    expect(plate(1)).not.toContain("Won");
    expect(screen.queryByTestId("seat-1-cards")).toBeNull();
    cleanup();
    await show([seat(0, "me"), seat(1, "carl")], last([false, false]));
    expect(screen.queryByTestId("seat-1-mucked")).toBeNull();
  });

  it("keeps my own row mine after I moved to another seat", async () => {
    await show([seat(1, "carl"), seat(2, "me")], { ...last([false, false]), seats: last([false, false]).seats.map((s) => ({ ...s, username: s.seat === 1 ? "me" : s.username, bot: false })) });
    expect(screen.getByTestId("show-both")).toBeTruthy();
    expect(lines()).toMatch(/You win/);
    expect(plate(2)).not.toContain("Won");
    expect(plate(1)).not.toContain("Won");
  });

  describe("how long the finished hand is held for my choice", () => {
    const seats = (): PublicTableState["seats"] => [seat(0, "me"), seat(1, "botty")];
    const mine: HandResultView = { ...last([true, true]), seats: last([true, true]).seats.map((s) => (s.seat === 0 ? { ...s, username: "me" } : s)) };
    /** Hand 4 is on the felt, then it settles and hand 5 is there at once: my buttons stay only as long as hand 4 is held. */
    async function settle(): Promise<void> {
      mocks.session = session;
      const socket = { connected: true, attempts: 0, authed: true, proving: false, state: tableState({ seats: seats(), hand: handOf() }), hole: null, result: null, notice: null, noticeCode: null, noticeSeq: 0, send, reconnect: vi.fn() } satisfies TableSocket;
      mocks.socket = socket;
      const { rerender } = render(<TablePage tableId={1} />);
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
      mocks.socket = { ...socket, state: tableState({ seats: seats(), hand: handOf({ handId: "5" }), lastResult: mine }) };
      rerender(<TablePage tableId={1} />);
    }
    const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms));

    it("is 7 s while the choice is open", async () => {
      await settle();
      wait(6_900);
      expect(screen.getByTestId("show-both")).toBeTruthy();
      wait(200);
      expect(screen.queryByTestId("show-cards")).toBeNull();
    });

    it("ends at the usual length once I mucked", async () => {
      await settle();
      wait(1_000);
      fireEvent.click(screen.getByTestId("muck"));
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "showCards", handId: "4", cards: [false, false] }));
      wait(2_780);
      expect(screen.getByTestId("cards-mucked")).toBeTruthy();
      wait(200);
      expect(screen.queryByTestId("cards-mucked")).toBeNull();
    });

    it("is the usual length with Always muck", async () => {
      localStorage.setItem("tp-table-settings", JSON.stringify({ afterHand: "muck" }));
      await settle();
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "showCards", handId: "4", cards: [false, false] }));
      wait(3_980);
      expect(screen.queryByTestId("cards-mucked")).toBeNull();
    });
  });

  it("changes nothing for a player who stayed", async () => {
    await show([alice!, seat(1, "botty")], last([true, true]));
    expect(plate(1)).toContain("Won");
    expect(screen.getByTestId("seat-1-cards")).toBeTruthy();
  });
});

describe("the deal", () => {
  it("gives one card at a time around the table from the seat after the button, and turns only mine", () => {
    const card = vi.spyOn(sound, "card");
    const seats = tableState().seats;
    const before = trackState(emptyTracker(), tableState({ hand: handOf({ stage: "seeds", actions: [] }), seats }));
    const dealtState = tableState({ hand: handOf(), seats });
    const hole = { handId: "4", seat: 0, cards: ALICE, salt: "0x00" as const };
    const { rerender } = render(<Stage {...stageProps} mySeat={0} state={before.last!} tracker={before} result={null} />);
    rerender(<Stage {...stageProps} mySeat={0} hole={hole} state={dealtState} tracker={trackState(before, dealtState)} result={null} />);
    const covered = (): number => document.querySelectorAll('[data-testid="own-hole"] .tp-sweat-card').length;
    expect(covered()).toBe(2);
    // Bob, alice, bob, alice: 98 ms apart at the default Cinematic speed (70 ms at Normal).
    for (const [ms, dealt] of [[0, 1], [98, 2], [98, 3], [98, 4]] as const) {
      act(() => void vi.advanceTimersByTime(ms));
      expect(card).toHaveBeenCalledTimes(dealt);
    }
    act(() => void vi.advanceTimersByTime(518));
    expect(covered()).toBe(0);
  });
});

describe("a run-out and its result", () => {
  const before = tableState({ hand: handOf({ board: BOARD.slice(0, 3), street: 1 }), seats: allInSeats(false) });
  const ranOut = tableState({ hand: handOf({ board: BOARD, street: 3, stage: "settling" }), seats: allInSeats(true) });
  const result = resultOf([true, true], [true, true]);
  const settled = tableState({ hand: null, lastResult: result });
  const mount = (releaseNow = false) => {
    const hook = renderHook(({ s, r, now }: { s: PublicTableState; r: HandResultView | null; now: boolean }) => useHeldTable(s, null, r, () => 3000, now), { initialProps: { s: before, r: null as HandResultView | null, now: false } });
    hook.rerender({ s: ranOut, r: null, now: false });
    hook.rerender({ s: settled, r: result, now: releaseNow });
    return hook.result;
  };

  it("keeps the board turning when the settle is faster, then holds the result as always", () => {
    const held = mount();
    const { totalMs } = runoutPlan(3, 5, 2);
    expect(held.current).toMatchObject({ runout: true, holding: false });
    act(() => void vi.advanceTimersByTime(totalMs - 1));
    expect(held.current).toMatchObject({ runout: true, holding: false });
    act(() => void vi.advanceTimersByTime(1));
    expect(held.current).toMatchObject({ runout: false, holding: true });
    expect(held.current.state?.hand?.handId).toBe("4");
    act(() => void vi.advanceTimersByTime(3000));
    expect(held.current).toMatchObject({ runout: false, holding: false });
    expect(held.current.state?.hand).toBeNull();
  });

  it("ends on a press on the felt, and never stands in the way of my turn", () => {
    const held = mount();
    const felt = document.createElement("div");
    felt.dataset.testid = "stage";
    document.body.append(felt);
    act(() => void fireEvent.pointerDown(document.body));
    expect(held.current.runout).toBe(true);
    act(() => void fireEvent.pointerDown(felt));
    expect(held.current).toMatchObject({ runout: false, holding: true });
    felt.remove();
    cleanup();
    expect(mount(true).current).toMatchObject({ runout: false, holding: false });
  });

  it("keeps the result while I press Show", () => {
    const held = mount();
    act(() => void vi.advanceTimersByTime(runoutPlan(3, 5, 2).totalMs));
    const panel = document.createElement("div");
    panel.innerHTML = '<div data-keeps-result=""><button></button></div>';
    document.body.append(panel);
    act(() => void fireEvent.pointerDown(panel.querySelector("button")!));
    expect(held.current.holding).toBe(true);
    act(() => void fireEvent.pointerDown(panel));
    expect(held.current.holding).toBe(false);
    panel.remove();
  });

  it("lists every street it brought in the hand log", () => {
    const preflop = trackState(emptyTracker(), tableState({ hand: handOf(), seats: allInSeats(false) }));
    const after = trackState(preflop, ranOut);
    const entries = after.fresh.filter((e) => e.type === "street");
    // Until the cards have turned, neither the log nor the announcements name them.
    expect(withoutFreshStreets(after).entries).toEqual(preflop.entries);
    expect(withoutFreshStreets(after).fresh).toEqual([]);
    expect(entries).toEqual([1, 2, 3].map((street) => ({ type: "street", street, board: BOARD.slice(0, street + 2) })));
  });
});
