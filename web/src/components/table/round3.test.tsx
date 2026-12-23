import { act as rtlAct, cleanup, render, renderHook, screen } from "@testing-library/react";
import { handLedgerAbi, type HandResultView, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CallData } from "../../lib/table/chain";
import { CONFIG, tableState } from "../../lib/table/fixtures";
import { boardBox, boxesIntersect, insideStage, revealedCards, compactLogBox, deckBox, fitStage, heroCardsBox, potBox, resultRowPlan, LAYOUTS, type Box } from "../../lib/table/layout";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { emptyTracker } from "../../lib/table/actionLog";
import { useHeldTable } from "../../lib/table/useHeldTable";
import { Stage } from "./Stage";
import { tableActions } from "./useTableActions";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  forceReducedMotion(null);
  setMotionMode("normal");
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const legal = { fold: true, check: true, call: null, raiseMin: null, raiseMax: null };

function turnState(handId: string, seq: number): PublicTableState {
  return { ...tableState(), hand: { handId, stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: "0", turn: { seat: 0, seq, legal, deadlineMs: Date.now() + 30000 } } };
}

describe("which hand a void names", () => {
  const voidWith = async (state: PublicTableState | null, handId: bigint | null, openHand: () => bigint) => {
    const run = vi.fn(async (_label: string, _call: CallData) => true);
    const notify = vi.fn();
    const reader = { request: async () => encodeFunctionResult({ abi: handLedgerAbi, functionName: "openHandOf", result: openHand() }) };
    const chain = { provider: reader, reader, config: CONFIG };
    await tableActions({ tableId: 1, state, signer: null, send: () => true, chain, txs: { txs: [], run, runOutcome: async () => "included" }, notify, closeSit: vi.fn() }).voidStalled(handId);
    return { hands: run.mock.calls.map(([, call]) => decodeFunctionData({ abi: handLedgerAbi, data: call.data }).args), notify };
  };
  const down = (): never => {
    throw new Error("down");
  };

  it("takes the hand read from the chain before the one the service last showed, and that before a new read", async () => {
    expect((await voidWith(turnState("9", 5), 11n, down)).hands).toEqual([[11n]]);
    expect((await voidWith(turnState("9", 5), null, down)).hands).toEqual([[9n]]);
    expect((await voidWith(null, null, () => 12n)).hands).toEqual([[12n]]);
  });

  it("says so when nothing names the hand, instead of doing nothing", async () => {
    const { hands, notify } = await voidWith(null, null, down);
    expect(hands).toEqual([]);
    expect(notify).toHaveBeenCalledWith("The chain could not be read, so the page does not know which hand to void. Nothing was sent. Try again, or use Force exit.");
  });
});

describe("a click is bound to the turn it was shown for", () => {
  const owner = privateKeyToAccount(generatePrivateKey()).address;
  const config: TableServiceConfig = { ...CONFIG };
  const build = (state: PublicTableState, send: (m: object) => void) =>
    tableActions({ tableId: 1, state, signer: { config, sessionKey: generatePrivateKey(), owner }, send, chain: null, txs: { txs: [], run: async () => true, runOutcome: async () => "included" }, notify: vi.fn(), closeSit: vi.fn() });

  it("a click carrying an old seq sends nothing", async () => {
    const send = vi.fn();
    const actions = build(turnState("9", 5), send);
    expect(await actions.act(1, 0n, { handId: "9", seq: 4 })).toBe(false);
    expect(await actions.act(1, 0n, { handId: "8", seq: 5 })).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it("a matching click sends exactly once", async () => {
    const send = vi.fn();
    const actions = build(turnState("9", 5), send);
    expect(await actions.act(1, 0n, { handId: "9", seq: 5 })).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("my turn ends the held showdown", () => {
  it("releases the hold at once when the raw state already has my turn in the next hand", () => {
    vi.useFakeTimers();
    forceReducedMotion(false);
    const result: HandResultView = { handId: "1", voided: false, board: [], rake: "0", uncalled: "0", seats: [] };
    const { result: held, rerender } = renderHook(({ s, now }) => useHeldTable(s, null, result, () => 60000, now), { initialProps: { s: turnState("1", 1), now: false } });
    rerender({ s: turnState("2", 1), now: false });
    expect(held.current.holding).toBe(true);
    expect(held.current.state?.hand?.handId).toBe("1");
    rtlAct(() => rerender({ s: turnState("2", 1), now: true }));
    expect(held.current.holding).toBe(false);
    expect(held.current.state?.hand?.handId).toBe("2");
  });
});

describe("compact log placement", () => {
  const L = LAYOUTS.land;
  const plate = (p: readonly [number, number]): Box => ({ x: p[0] - 75, y: p[1] - 45, w: 150, h: 90 });
  it("lies inside the stage and clear of every seat plate, the hero's cards and the bets", () => {
    const box = compactLogBox(L);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.w).toBeLessThanOrEqual(L.w);
    expect(box.y + box.h).toBeLessThanOrEqual(L.h);
    for (const seat of L.seats) expect(boxesIntersect(box, plate(seat))).toBe(false);
    for (const bet of L.bets) expect(boxesIntersect(box, { x: bet[0] - 60, y: bet[1] - 30, w: 120, h: 60 })).toBe(false);
    expect(boxesIntersect(box, { x: L.hero[0] - 90, y: L.hero[1] - 70, w: 180, h: 140 })).toBe(false);
  });
  it("stays inside the room on screen at 1280, 1440 and 1920 windows, drawer open and closed", () => {
    for (const [room, h] of [[1236, 800], [1396, 800], [1540, 980], [900, 800], [1060, 1000]] as const) {
      const fit = fitStage(room, h, L);
      const box = compactLogBox(L);
      expect(fit.x + (box.x + box.w) * fit.s).toBeLessThanOrEqual(room + 0.001);
      expect(fit.y + (box.y + box.h) * fit.s).toBeLessThanOrEqual(h + 0.001);
    }
  });
});

describe("stage during the result", () => {
  const result: HandResultView = { handId: "4", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 0, bot: false, username: "alice", folded: false, hole: [3, 30], committed: "0", payout: w(2) }] };
  const props = { mySeat: 0, hole: { handId: "4", seat: 0, cards: [3, 30] as [number, number], salt: "0x00" as const }, commitment: null, canSit: false, settings: DEFAULT_SETTINGS, layoutName: "land" as const, nowMs: Date.now(), onSit: vi.fn(), tracker: emptyTracker() };
  const base = tableState();

  it("keeps my own cards face up after the state dropped the hand", () => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    render(<Stage {...props} state={{ ...base, hand: null }} result={result} />);
    expect(screen.getByTestId("own-hole").querySelectorAll("[data-card]")).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it("shows a check tag at the seat, and no action tags once the result starts", () => {
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    const tags = { 1: { kind: "check" as const, text: "Check" } };
    const live: PublicTableState = { ...base, hand: { handId: "4", stage: "betting", buttonSeat: 0, street: 1, board: [], pot: w(2), betToMatch: "0", turn: null } };
    const { rerender } = render(<Stage {...props} state={live} result={null} actions={tags} />);
    const tag = screen.getByTestId("seat-1-action");
    expect(tag.closest('[data-testid="seat-1"]')).not.toBeNull();
    rerender(<Stage {...props} state={live} result={{ ...result, handId: "4" }} actions={tags} />);
    expect(screen.queryByTestId("seat-1-action")).toBeNull();
    expect(screen.queryByTestId("own-hand-name")).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("result row placement", () => {
  it("lies in the strip under the board, clear of the board, the deck, the pot text and the hero's cards, at both layouts", () => {
    for (const L of [LAYOUTS.land, LAYOUTS.port]) {
      for (const cs of ["s", "m", "l"] as const) {
        for (const lines of [1, 2, 4]) {
          const plan = resultRowPlan(L, lines, cs);
          const row = plan.box;
          for (const other of [boardBox(L, cs), deckBox(L, cs), potBox(L), heroCardsBox(L, cs)]) expect(boxesIntersect(row, other)).toBe(false);
          // 6px clearance to the hero's rotated, lifted cards, and 8px under the board.
          expect(heroCardsBox(L, cs).y - (row.y + row.h)).toBeGreaterThanOrEqual(6 - 0.001);
          const gap = row.y - (boardBox(L, cs).y + boardBox(L, cs).h);
          expect(gap).toBeGreaterThanOrEqual(2 - 0.001);
          if (L === LAYOUTS.land) expect(gap).toBeCloseTo(8);
          expect(plan.shown + plan.more).toBe(lines);
          expect(row.x).toBeGreaterThanOrEqual(0);
          expect(row.x + row.w).toBeLessThanOrEqual(L.w);
          expect(row.y + row.h).toBeLessThanOrEqual(L.h);
        }
      }
    }
  });
});

describe("hero cards box", () => {
  it("is taller than the unrotated cards (fan and hover lift) and keeps the hero centre inside", () => {
    const L = LAYOUTS.land;
    const box = heroCardsBox(L, "m");
    expect(box.h).toBeGreaterThan(104 * 1.4 + 8);
    expect(box.y).toBeLessThan(L.hero[1] - (104 * 1.4) / 2);
    expect(box.y + box.h).toBeGreaterThan(L.hero[1]);
  });
});

describe("round 5", () => {
  it("shows exactly one form of the key chip, by window width", async () => {
    const { TopBar } = await import("./TopBar");
    const expiry = BigInt(Math.floor(Date.now() / 1000) + 23 * 3600 + 600);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const bar = <TopBar tableId={1} state={null} lobby={null} seated={false} drawerOpen={false} onToggleDrawer={() => {}} onLeave={() => {}} decision="ready" keyExpiry={expiry} nowSeconds={nowSeconds} />;
    for (const [width, text] of [[1900, "Session key"], [1280, "Key "]] as const) {
      vi.stubGlobal("innerWidth", width);
      const view = render(bar);
      const chip = screen.getByTestId("key-chip");
      expect(chip.childNodes).toHaveLength(1);
      expect(chip.textContent?.startsWith(text)).toBe(true);
      expect(chip.getAttribute("title")).toMatch(/^Session key /);
      view.unmount();
      vi.unstubAllGlobals();
    }
  });

  it("keeps every seat's revealed cards inside the stage, in both layouts, for the spectator and the seated view", () => {
    for (const L of [LAYOUTS.land, LAYOUTS.port]) {
      L.seats.forEach((at, i) => {
        const side = L.side[i] ?? "c";
        for (const card of revealedCards(L, at, side)) expect(insideStage(card, L)).toBe(true);
      });
    }
  });

  it("hides the queue column while the result is on the felt", async () => {
    const { ActionArea } = await import("./ActionArea");
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1300, height: 200, x: 0, y: 0, top: 0, left: 0, right: 1300, bottom: 200, toJSON: () => ({}) });
    const betting: PublicTableState = { ...turnState("3", 1), hand: { ...turnState("3", 1).hand!, turn: null } };
    const { rerender } = render(<ActionArea state={betting} mySeat={0} nowMs={Date.now()} hint="" onAct={() => {}} />);
    expect(screen.queryByTestId("queue-column")?.textContent).toContain("Queue for your turn");
    rerender(<ActionArea state={betting} mySeat={0} nowMs={Date.now()} hint="" resultShowing onAct={() => {}} />);
    expect(screen.queryByTestId("queue-column")?.textContent ?? "").not.toContain("Queue for your turn");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

describe("round 7", () => {
  it("shows the queue column and the Your hand block only to a seated player dealt into the hand", async () => {
    const { ActionArea } = await import("./ActionArea");
    vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 1300, height: 200, x: 0, y: 0, top: 0, left: 0, right: 1300, bottom: 200, toJSON: () => ({}) });
    const base = turnState("3", 1);
    const state: PublicTableState = { ...base, hand: { ...base.hand!, turn: { ...base.hand!.turn!, seat: 1 } } };
    const { rerender } = render(<ActionArea state={state} mySeat={null} nowMs={Date.now()} hint="Sign in" onAct={() => {}} />);
    expect(screen.queryByText("Queue for your turn")).toBeNull();
    expect(screen.queryByTestId("your-hand")).toBeNull();
    expect(screen.getByTestId("turn-indicator").textContent).toContain("to act");
    rerender(<ActionArea state={state} mySeat={0} ownHandName="Pair of kings" nowMs={Date.now()} hint="" onAct={() => {}} />);
    expect(screen.queryByText("Queue for your turn")).not.toBeNull();
    expect(screen.queryByTestId("your-hand")).not.toBeNull();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});

describe("fix pass 2", () => {
  const owner2 = privateKeyToAccount(generatePrivateKey()).address;
  const build = (state: PublicTableState, send: (m: object) => void, notify: (t: string) => void, sessionKey = generatePrivateKey()) =>
    tableActions({ tableId: 1, state, signer: { config: { ...CONFIG }, sessionKey, owner: owner2 }, send, chain: null, txs: { txs: [], run: async () => true, runOutcome: async () => "included" }, notify, closeSit: vi.fn() });

  it("tells the player when a click or a queued action is refused because the turn changed", async () => {
    const notify = vi.fn();
    const send = vi.fn();
    const actions = build(turnState("9", 5), send, notify);
    expect(await actions.act(1, 0n, { handId: "9", seq: 4 })).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("The table moved on before your click arrived. Nothing was sent.");
    expect(await actions.act(1, 0n, { handId: "9", seq: 4 }, true)).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("Your queued action was not sent: the turn had changed.");
    expect(send).not.toHaveBeenCalled();
  });

  it("restores the bar and says so when signing fails", async () => {
    const notify = vi.fn();
    const send = vi.fn();
    const actions = build(turnState("9", 5), send, notify, "0x00" as `0x${string}`);
    expect(await actions.act(1, 0n, { handId: "9", seq: 5 })).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("Could not sign that action. Nothing was sent.");
    expect(send).not.toHaveBeenCalled();
  });

  it("shows Hand complete (or the void text) in the band while the result is on the felt", async () => {
    const { ActionArea } = await import("./ActionArea");
    const betting: PublicTableState = { ...turnState("3", 1), hand: { ...turnState("3", 1).hand!, stage: "settling", turn: null } };
    const { rerender } = render(<ActionArea state={betting} mySeat={0} nowMs={Date.now()} hint="" resultShowing onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Hand complete.");
    rerender(<ActionArea state={betting} mySeat={0} nowMs={Date.now()} hint="" resultShowing resultVoided onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Hand voided. Every chip was returned.");
    rerender(<ActionArea state={betting} mySeat={0} nowMs={Date.now()} hint="" onAct={() => {}} />);
    expect(screen.getByTestId("turn-indicator").textContent).toBe("Settling the hand on the chain.");
  });
});

describe("fix pass 3", () => {
  it("act reports a closed connection and sends nothing as sent", async () => {
    const notify = vi.fn();
    const send = vi.fn(() => false);
    const owner3 = privateKeyToAccount(generatePrivateKey()).address;
    const actions = tableActions({ tableId: 1, state: turnState("9", 5), signer: { config: { ...CONFIG }, sessionKey: generatePrivateKey(), owner: owner3 }, send, chain: null, txs: { txs: [], run: async () => true, runOutcome: async () => "included" }, notify, closeSit: vi.fn() });
    expect(await actions.act(1, 0n, { handId: "9", seq: 5 })).toBe(false);
    expect(notify).toHaveBeenLastCalledWith("Not connected to the table. Nothing was sent.");
  });

  it("sit and leave on a closed connection notify and do not report success", async () => {
    const notify = vi.fn();
    const closeSit = vi.fn();
    const owner4 = privateKeyToAccount(generatePrivateKey()).address;
    const actions = tableActions({ tableId: 1, state: turnState("9", 5), signer: { config: { ...CONFIG }, sessionKey: generatePrivateKey(), owner: owner4 }, send: () => false, chain: null, txs: { txs: [], run: async () => true, runOutcome: async () => "included" }, notify, closeSit });
    await actions.sit(0, 1n);
    expect(notify).toHaveBeenLastCalledWith("Not connected to the table. Nothing was sent.");
    expect(closeSit).not.toHaveBeenCalled();
    notify.mockClear();
    await actions.leave();
    expect(notify).toHaveBeenLastCalledWith("Not connected to the table. Nothing was sent.");
  });

  it("useTableSocket.send returns false while no connection is open", async () => {
    const { useTableSocket } = await import("../../lib/table/useTableSocket");
    const { result } = renderHook(() => useTableSocket({ wsUrl: null, table: 1, owner: null, sessionKey: null, chain: null }));
    expect(result.current.send({ type: "x" })).toBe(false);
  });
});
