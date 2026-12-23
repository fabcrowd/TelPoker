import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import type { HandResultView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyTracker, type ActionTag, type ActionTracker, type LogEntry } from "../../lib/table/actionLog";
import { compactRows } from "../../lib/table/compactRows";
import { tableState } from "../../lib/table/fixtures";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { initials, portraitIndex } from "../../lib/table/portrait";
import { sameValue } from "../../lib/table/sameValue";
import { DEFAULT_SETTINGS } from "../../lib/table/settings";
import { sound } from "../../lib/table/sound";
import { CompactLog } from "./ActionLog";
import { Portrait, PORTRAIT_COUNT } from "./Portrait";
import { SeatView, type SeatViewProps } from "./SeatView";
import { Stage, type StageProps } from "./Stage";
import { useChoreo } from "./useChoreo";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe(): void {} disconnect(): void {} });
  // Motion off: every count shows its end value at once.
  forceReducedMotion(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  forceReducedMotion(null);
  setMotionMode("normal");
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const hand = (over: Partial<NonNullable<PublicTableState["hand"]>> = {}): NonNullable<PublicTableState["hand"]> => ({ handId: "4", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: "0", turn: null, ...over });
const seat = tableState().seats[1]!;
const seatProps: SeatViewProps = { seatNo: 1, at: [0, 0], side: "l", seat, isHero: false, isTurn: false, clock: null, clockLow: false, pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: vi.fn() };
const stageProps: Omit<StageProps, "state" | "result"> = { mySeat: 0, hole: null, commitment: null, canSit: false, settings: DEFAULT_SETTINGS, layoutName: "land", nowMs: 0, onSit: vi.fn(), tracker: emptyTracker() };

describe("action tags sit at the seats", () => {
  const withBet = (n: number): PublicTableState => ({ ...tableState(), hand: hand(), seats: tableState().seats.map((s) => (s.seat === 1 ? { ...s, streetBet: w(n) } : s)) });
  const tag = (kind: ActionTag["kind"], text: string): Record<number, ActionTag> => ({ 1: { kind, text } });

  it("draws the tag inside the seat and only one amount on the felt", () => {
    render(<Stage {...stageProps} state={withBet(2)} result={null} actions={tag("call", "Call 1.00")} />);
    const el = screen.getByTestId("seat-1-action");
    expect(el.closest('[data-testid="seat-1"]')).not.toBeNull();
    expect(el.textContent).toBe("Call 1.00");
    expect(screen.getByTestId("seat-1-bet").parentElement?.textContent).toBe("2.00");
  });
  it("reads SB and BB for the blinds", () => {
    for (const [kind, text] of [["sb", "SB"], ["bb", "BB"]] as const) {
      render(<SeatView {...seatProps} action={{ kind, text: "Small blind 1.00" }} />);
      expect(screen.getByTestId("seat-1-action").textContent).toBe(text);
      cleanup();
    }
  });
  it("a check tag is grey", () => {
    render(<SeatView {...seatProps} action={{ kind: "check", text: "Check" }} />);
    expect(screen.getByTestId("seat-1-action").className).toContain("check");
    expect(screen.getByTestId("seat-1-action").className).not.toContain("raise");
  });
  it("says All in once, and still says it for the runner", () => {
    render(<SeatView {...seatProps} seat={{ ...seat, allIn: true }} action={{ kind: "allin", text: "All in 5.00" }} />);
    expect(screen.getByTestId("seat-1").textContent?.match(/All in/g)).toHaveLength(1);
  });
  it("drops the amount on the narrow stage", () => {
    render(<SeatView {...seatProps} shortTags action={{ kind: "raise", text: "Raise to 6.00" }} />);
    expect(screen.getByTestId("seat-1-action").textContent).toBe("Raise");
  });
});

describe("the result moment on the stage", () => {
  const board = [0, 18, 33, 48, 11];
  const result: HandResultView = {
    handId: "4", voided: false, board, rake: "0", uncalled: "0",
    pots: [{ amount: w(3), winners: [{ seat: 1, amount: w(3) }] }],
    seats: [
      { seat: 0, bot: false, username: "alice", folded: false, hole: [14, 28], committed: w(1), payout: "0" },
      { seat: 1, bot: false, username: "bob", folded: false, hole: [24, 27], committed: w(2), payout: w(3) },
    ],
  };
  const hole = { handId: "4", seat: 0, cards: [14, 28] as [number, number], salt: "0x00" as const };
  const classesOf = (card: number): string => document.querySelector(`[data-card="${card}"]`)?.className ?? "";

  it("lifts the winning five and dims the other cards", () => {
    render(<Stage {...stageProps} hole={hole} state={{ ...tableState(), hand: hand({ board }) }} result={result} />);
    expect(document.querySelectorAll(".tp-card.win")).toHaveLength(5);
    expect(classesOf(24)).toContain("win");
    expect(classesOf(11)).toContain("win");
    for (const c of [27, 14, 28, 0]) expect(classesOf(c)).toContain("dim");
  });
  it("shows an empty pot and the paid stack while data-wei keeps the confirmed values", () => {
    render(<Stage {...stageProps} state={{ ...tableState(), hand: hand({ board }) }} result={result} />);
    expect(screen.getByTestId("pot").textContent).toBe("0.00");
    expect(screen.getByTestId("pot").getAttribute("data-wei")).toBe(w(3));
    expect(screen.getByTestId("seat-1-stack").textContent).toBe("93.00 TEL");
    expect(screen.getByTestId("seat-1-stack").getAttribute("data-wei")).toBe(w(90));
    expect(screen.getByTestId("seat-0-stack").textContent).toBe("100.00 TEL");
  });
  it("does not pay a seat twice once the state has dropped the hand", () => {
    render(<Stage {...stageProps} state={{ ...tableState(), hand: null }} result={result} />);
    expect(screen.getByTestId("seat-1-stack").textContent).toBe("90.00 TEL");
  });
});

describe("live side pots and pot chips", () => {
  const seats = (a: number, b: number, allIn: boolean) => [
    { ...tableState().seats[0]!, committed: w(a), allIn, stack: "0" },
    { ...tableState().seats[1]!, committed: w(b) },
    { ...tableState().seats[1]!, seat: 2, username: "cy", committed: w(b) },
  ];
  it("shows Main and Side only when an all-in splits the pot", () => {
    const { rerender } = render(<Stage {...stageProps} state={{ ...tableState(), hand: hand({ pot: w(7) }), seats: seats(1, 3, true) }} result={null} />);
    expect(screen.getByTestId("pot-split").textContent).toBe("Main 3.00 · Side 4.00");
    rerender(<Stage {...stageProps} state={{ ...tableState(), hand: hand({ pot: w(9) }), seats: seats(3, 3, false) }} result={null} />);
    expect(screen.queryByTestId("pot-split")).toBeNull();
  });
  it("puts a chip pile beside a pot that has chips, outside the pot's own text", () => {
    const { rerender } = render(<Stage {...stageProps} state={{ ...tableState(), hand: hand() }} result={null} />);
    expect(document.querySelector(".tp-pot .tp-chipstack")).not.toBeNull();
    expect(screen.getByTestId("pot").textContent).toBe("3.00");
    rerender(<Stage {...stageProps} state={{ ...tableState(), hand: null }} result={null} />);
    expect(document.querySelector(".tp-pot .tp-chipstack")).toBeNull();
  });
});

describe("portraits", () => {
  it("has at least twelve, and gives a name the same one every time", () => {
    expect(PORTRAIT_COUNT).toBeGreaterThanOrEqual(12);
    expect(portraitIndex("alice", PORTRAIT_COUNT)).toBe(portraitIndex("alice", PORTRAIT_COUNT));
    const all = new Set(Array.from({ length: 400 }, (_, i) => portraitIndex(`player${i}`, PORTRAIT_COUNT)));
    expect(all.size).toBe(PORTRAIT_COUNT);
  });
  it("draws an inline portrait, and two letters when there is none", () => {
    const { container, rerender } = render(<Portrait name="tel_ann" />);
    expect(container.querySelector("svg[data-portrait]")).not.toBeNull();
    rerender(<Portrait name="tel_ann" variant={null} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(container.textContent).toBe("TA");
  });
  it("makes two letters from any username", () => {
    expect([initials("alice"), initials("river_fox"), initials("x"), initials("")]).toEqual(["AL", "RF", "X", "?"]);
  });
});

describe("empty seats", () => {
  it("is a labelled ring and nothing else when sitting is not possible", () => {
    render(<SeatView {...seatProps} seat={undefined} />);
    expect(screen.getByRole("img", { name: "Seat 2, empty" })).toBeTruthy();
    expect(screen.getByTestId("seat-1").textContent).toBe("");
    expect(screen.getByTestId("seat-1-plate")).toBeTruthy();
  });
  it("keeps Sit here as an outline button", () => {
    render(<SeatView {...seatProps} seat={undefined} canSit />);
    const button = screen.getByTestId("sit-here-1");
    expect(button.textContent).toBe("Sit here");
    expect(button.className).not.toContain("primary");
  });
});

describe("the This hand panel", () => {
  const action = (n: number): LogEntry => ({ type: "action", seat: 0, username: `u${n}`, tag: { kind: "call", text: `Call ${n}` } });
  const street = (n: number): LogEntry => ({ type: "street", street: n, board: [] });

  it("keeps the newest three actions with the street dividers among them, four rows at most", () => {
    expect(compactRows([street(0), action(1), action(2), street(1), action(3)])).toEqual([action(1), action(2), street(1), action(3)]);
    expect(compactRows([action(1), action(2), action(3), action(4)])).toEqual([action(2), action(3), action(4)]);
    expect(compactRows([street(0), action(1), street(1), action(2), street(2), action(3)])).toHaveLength(4);
  });
  it("highlights the newest action and names the street", () => {
    render(<CompactLog tracker={{ ...emptyTracker(), entries: [street(0), action(1), street(1), action(2)] }} />);
    expect(screen.getByText("Flop")).toBeTruthy();
    expect(document.querySelectorAll("[data-newest]")).toHaveLength(1);
    expect(document.querySelector("[data-newest]")?.textContent).toContain("u2");
  });
});

describe("seats re-render only when something they show changed", () => {
  it("compares values, not identities", () => {
    expect(sameValue({ a: [1, 2], b: { c: 3n } }, { a: [1, 2], b: { c: 3n } })).toBe(true);
    expect(sameValue({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(sameValue(null, {})).toBe(false);
  });
  it("skips a new but equal seat object", () => {
    const read = vi.fn(() => "NL");
    const counted = (): typeof seat => Object.defineProperty({ ...seat }, "country", { get: read, enumerable: true });
    const { rerender } = render(<SeatView {...seatProps} seat={counted()} />);
    read.mockClear();
    rerender(<SeatView {...seatProps} seat={counted()} />);
    // One read on each side of the comparison, and none by a render.
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe("chips and sound follow the big blind", () => {
  const bb = 10n ** 15n;
  const geo = { seat: () => [0, 0] as const, bet: () => [0, 0] as const, pot: [0, 0] as const, deck: [0, 0] as const };
  const base = emptyTracker();
  const setup = (first: { tracker: ActionTracker; result: HandResultView | null }) => {
    const stage = document.createElement("div");
    const append = vi.spyOn(stage, "append");
    const hook = renderHook((p: typeof first) => useChoreo({ current: stage }, p.tracker, p.result, null, false, DEFAULT_SETTINGS, geo, bb), { initialProps: first });
    return { ...hook, append };
  };

  it("pitches a bet by its size in big blinds", () => {
    const chips = vi.spyOn(sound, "chips");
    const { rerender } = setup({ tracker: { ...base, batch: 1 }, result: null });
    act(() => rerender({ tracker: { ...base, batch: 2, fresh: [{ type: "action", seat: 0, username: "a", tag: { kind: "bet", text: "Bet", added: 30n * bb } }] }, result: null }));
    expect(chips).toHaveBeenCalledWith(30, 0);
  });
  it("plays the big-pot sound from 100 big blinds and sends several chips to the winner", () => {
    forceReducedMotion(false);
    const pot = vi.spyOn(sound, "pot");
    const { rerender, append } = setup({ tracker: base, result: null });
    const result: HandResultView = { handId: "1", voided: false, board: [], rake: "0", uncalled: "0", seats: [{ seat: 0, bot: false, username: "a", folded: false, hole: null, committed: "0", payout: (100n * bb).toString() }] };
    act(() => rerender({ tracker: base, result }));
    expect(pot).toHaveBeenCalledWith(true, 0);
    expect(append).toHaveBeenCalledTimes(6);
  });
  it("flies no chips and plays no win sound for a seat that only got its uncalled bet back", () => {
    forceReducedMotion(false);
    const win = vi.spyOn(sound, "win");
    win.mockClear();
    const seat = (n: number, committed: bigint, payout: bigint) => ({ seat: n, bot: false, username: `p${n}`, folded: false, hole: null, committed: (committed * bb).toString(), payout: (payout * bb).toString() });
    const result: HandResultView = { handId: "1", voided: false, board: [], rake: "0", uncalled: (3n * bb).toString(), seats: [seat(0, 5n, 3n), seat(1, 2n, 4n)], pots: [{ amount: (4n * bb).toString(), winners: [{ seat: 1, amount: (4n * bb).toString() }] }] };
    const chipsFor = (mySeat: number): number => {
      const stage = document.createElement("div");
      const append = vi.spyOn(stage, "append");
      const { rerender } = renderHook((p: { result: HandResultView | null }) => useChoreo({ current: stage }, base, p.result, mySeat, false, DEFAULT_SETTINGS, geo, bb), { initialProps: { result: null as HandResultView | null } });
      act(() => rerender({ result }));
      return append.mock.calls.length;
    };
    expect(chipsFor(0)).toBe(4);
    expect(win).not.toHaveBeenCalled();
    expect(chipsFor(1)).toBe(4);
    expect(win).toHaveBeenCalledTimes(1);
  });
});
