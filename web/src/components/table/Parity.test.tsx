import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { HandResultView, LegalView, PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { forceReducedMotion, setMotionMode } from "../../lib/table/motion";
import { eventAnnouncements } from "../../lib/table/announce";
import { emptyTracker, trackState } from "../../lib/table/actionLog";
import { resultLines } from "../../lib/table/resultLines";
import { ActionArea } from "./ActionArea";
import { CountText } from "./CountText";
import { SeatView, type SeatViewProps } from "./SeatView";

afterEach(() => {
  cleanup();
  forceReducedMotion(null);
  setMotionMode("normal");
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();
const legal = (o: Partial<LegalView> = {}): LegalView => ({ fold: true, check: false, call: w(2), raiseMin: null, raiseMax: null, ...o });

function bettingState(turnSeat: number | null, seq: number, toMatch: number, myBet = 0): PublicTableState {
  const s = tableState();
  return {
    ...s,
    seats: s.seats.map((x) => (x.seat === 0 ? { ...x, streetBet: w(myBet) } : x)),
    hand: { handId: "9", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: w(3), betToMatch: w(toMatch), turn: turnSeat === null ? null : { seat: turnSeat, seq, legal: legal({ call: toMatch - myBet > 0 ? w(toMatch - myBet) : null, check: toMatch - myBet === 0 }), deadlineMs: Date.now() + 30000 } },
  };
}

describe("pre-actions", () => {
  it("queues while it is not my turn and sends the action when the turn starts", () => {
    const onAct = vi.fn();
    const { rerender } = render(<ActionArea state={bettingState(1, 1, 2)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    fireEvent.click(screen.getByTestId("pre-call"));
    expect(screen.getByTestId("pre-queued").textContent).toContain("call 2.00");
    expect(onAct).not.toHaveBeenCalled();
    rerender(<ActionArea state={bettingState(0, 2, 2)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    expect(onAct).toHaveBeenCalledWith(2, 0n, expect.objectContaining({ handId: expect.any(String), seq: expect.any(Number) }), true);
    expect(onAct).toHaveBeenCalledTimes(1);
  });

  it("cancels a queued call when the amount to call changes", () => {
    const onAct = vi.fn();
    const { rerender } = render(<ActionArea state={bettingState(1, 1, 2)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    fireEvent.click(screen.getByTestId("pre-call"));
    rerender(<ActionArea state={bettingState(1, 2, 6)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    expect(screen.queryByTestId("pre-queued")).toBeNull();
    rerender(<ActionArea state={bettingState(0, 3, 6)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    expect(onAct).not.toHaveBeenCalled();
  });

  it("check/fold folds when there is a bet", () => {
    const onAct = vi.fn();
    const { rerender } = render(<ActionArea state={bettingState(1, 1, 2)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    fireEvent.click(screen.getByTestId("pre-checkfold"));
    rerender(<ActionArea state={bettingState(0, 2, 2)} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />);
    expect(onAct).toHaveBeenCalledWith(0, 0n, expect.objectContaining({ handId: expect.any(String), seq: expect.any(Number) }), true);
  });
});

describe("seat reveal and count text", () => {
  const seat = tableState().seats[1];
  const base: SeatViewProps = { seatNo: 1, at: [0, 0], side: "c", seat, isHero: false, isTurn: false, clock: null, clockLow: false, pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: vi.fn() };

  it("marks revealed cards with the hand they come from, and nothing else", () => {
    render(<SeatView {...base} reveal={{ handId: "9", cards: [3, 30] }} />);
    const cards = screen.getByTestId("seat-1-revealed").querySelectorAll("[data-card]");
    expect(cards).toHaveLength(2);
    cards.forEach((c) => expect(c.getAttribute("data-revealed-hand")).toBe("9"));
  });

  it("a seat with no reveal shows only backs (no data-card)", () => {
    render(<SeatView {...base} />);
    expect(document.querySelectorAll("[data-card]")).toHaveLength(0);
  });

  it("keeps the exact wei in data-wei from the first frame, while the text counts", () => {
    forceReducedMotion(false);
    setMotionMode("normal");
    const { rerender } = render(<CountText wei={w(100)} data-testid="n" />);
    rerender(<CountText wei={w(140)} data-testid="n" />);
    expect(screen.getByTestId("n").getAttribute("data-wei")).toBe(w(140));
  });

  it("Motion Off shows the new value at once", () => {
    forceReducedMotion(false);
    setMotionMode("off");
    const { rerender } = render(<CountText wei={w(100)} data-testid="n" />);
    act(() => rerender(<CountText wei={w(140)} data-testid="n" />));
    expect(screen.getByTestId("n").textContent).toBe("140.00");
  });
});

describe("result lines and announcements", () => {
  const result = (over: Partial<HandResultView> = {}): HandResultView => ({
    handId: "9", voided: false, board: [8, 9, 10, 11, 25], rake: "0", uncalled: "0",
    seats: [
      { seat: 0, bot: false, username: "alice", folded: false, hole: [12, 0], committed: w(4), payout: "0" },
      { seat: 1, bot: false, username: "bob", folded: false, hole: [7, 0 + 13 * 2], committed: w(4), payout: w(8) },
    ],
    ...over,
  });

  it("names the winner and the hand, from the revealed cards and the board", () => {
    // bob: 9 (rank 7) + board 10..K of clubs (8..11) => straight, 10 high? 8,9,10,11 + 7 = straight flush of clubs
    expect(resultLines(result(), null)[0]).toContain("bob wins 8.00 with a straight flush");
    expect(resultLines(result(), 1)[0]).toContain("You win 8.00");
  });

  it("gives one line per pot when the server names the pots, in award order", () => {
    const pots = [{ amount: w(6), winners: [{ seat: 1, amount: w(6) }] }, { amount: w(2), winners: [{ seat: 0, amount: w(2) }] }];
    const lines = resultLines({ ...result(), pots } as never, null);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Main pot: bob wins 6.00/);
    expect(lines[1]).toMatch(/^Side pot: alice wins 2.00/);
  });

  it("announces each new event in words", () => {
    let t = trackState(emptyTracker(), tableState({ hand: { handId: "1", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } }));
    t = { ...t, fresh: [{ type: "action", seat: 1, username: "bob", tag: { kind: "raise", text: "Raise to 6.00" } }, { type: "street", street: 1, board: [0, 14, 27] }] };
    const text = eventAnnouncements(t.fresh);
    expect(text).toContain("bob raises to 6.00.");
    expect(text).toContain("Flop:");
  });
});
