import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PublicTableState } from "@telcoinpoker/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { InviteSeats } from "./InvitePanel";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();

interface Spot {
  turnSeat: number;
  seq: number;
  toMatch: number;
  street?: number;
  handId?: string;
}

function spot({ turnSeat, seq, toMatch, street = 0, handId = "9" }: Spot): PublicTableState {
  const s = tableState();
  return {
    ...s,
    seats: s.seats.map((x) => (x.seat === 0 ? { ...x, streetBet: "0" } : x)),
    hand: { handId, stage: "betting", buttonSeat: 0, street, board: [1, 2, 3, 4, 5].slice(0, street === 0 ? 0 : street + 2), pot: w(3), betToMatch: w(toMatch), turn: { seat: turnSeat, seq, legal: { fold: true, check: toMatch === 0, call: toMatch === 0 ? null : w(toMatch), raiseMin: null, raiseMax: null }, deadlineMs: Date.now() + 30000 } },
  };
}

const area = (state: PublicTableState, onAct: () => void = () => {}) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" onAct={onAct} />;
const pressed = (id: string): string | null => screen.getByTestId(id).getAttribute("aria-pressed");

describe("the invite in the action area", () => {
  const waiting = spot({ turnSeat: 1, seq: 1, toMatch: 2 });
  const myTurn = spot({ turnSeat: 0, seq: 2, toMatch: 2 });
  const shown = (state: PublicTableState, mySeat: number | null = 0, invite = true) => render(<ActionArea state={state} mySeat={mySeat} nowMs={Date.now()} hint="watching" invite={invite} onAct={() => undefined} />);

  it.each([
    ["waiting for my turn", waiting, 0],
    ["waiting for a hand", tableState({ status: "idle" }), 0],
    ["watching", waiting, null],
  ])("stands beside the line while %s", (_name, state, mySeat) => {
    shown(state, mySeat);
    const button = screen.getByTestId("band-invite");
    expect(button.textContent).toBe("Invite");
    expect(button.className).toContain("quiet");
    // The status region says what it says; the button is not part of it.
    expect(button.closest("[role=status]")).toBeNull();
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Invite a friend to Table 1" })).toBeTruthy();
  });

  it("is not there on my turn, and its panel goes when my turn comes", () => {
    // As on the table page, which says through the context whose turn it is.
    const page = (state: PublicTableState, turn: boolean) => (
      <InviteSeats.Provider value={{ free: 1, myTurn: turn }}>
        <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" invite onAct={() => undefined} />
      </InviteSeats.Provider>
    );
    const view = render(page(waiting, false));
    fireEvent.click(screen.getByTestId("band-invite"));
    view.rerender(page(myTurn, true));
    expect(screen.queryByTestId("band-invite")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("is not there when something is asked of the player", () => {
    shown(waiting, null, false);
    expect(screen.queryByTestId("band-invite")).toBeNull();
  });

  it("is not there a second time beside the alone prompt's own", () => {
    const s = tableState();
    shown({ ...s, status: "idle", seats: [{ ...s.seats[0]!, inHand: false }] });
    expect(screen.getByTestId("alone-invite")).toBeTruthy();
    expect(screen.queryByTestId("band-invite")).toBeNull();
  });
});

describe("a queued pre-action ends with its street, its hand and its amount", () => {
  const cases: { name: string; pre: string; from: Spot; to: Spot }[] = [
    { name: "Check / Fold when my turn comes on the next street", pre: "pre-checkfold", from: { turnSeat: 1, seq: 1, toMatch: 2 }, to: { turnSeat: 0, seq: 2, toMatch: 4, street: 1 } },
    { name: "Call any when my turn comes on the next street", pre: "pre-callany", from: { turnSeat: 1, seq: 1, toMatch: 2 }, to: { turnSeat: 0, seq: 2, toMatch: 4, street: 1 } },
    { name: "Check / Fold when my turn comes in the next hand", pre: "pre-checkfold", from: { turnSeat: 1, seq: 1, toMatch: 2 }, to: { turnSeat: 0, seq: 0, toMatch: 2, handId: "10" } },
    { name: "Check when there is now something to call", pre: "pre-check", from: { turnSeat: 1, seq: 1, toMatch: 0 }, to: { turnSeat: 0, seq: 2, toMatch: 2 } },
  ];
  it.each(cases)("$name", ({ pre, from, to }) => {
    const onAct = vi.fn();
    const { rerender } = render(area(spot(from), onAct));
    fireEvent.click(screen.getByTestId(pre));
    expect(pressed(pre)).toBe("true");
    rerender(area(spot(to), onAct));
    expect(onAct).not.toHaveBeenCalled();
    expect((screen.getByTestId("act-fold") as HTMLButtonElement).disabled).toBe(false);
  });

  it("is also gone while I still wait: next street, next hand, and a Check once somebody bets", () => {
    const { rerender } = render(area(spot({ turnSeat: 1, seq: 1, toMatch: 0 })));
    fireEvent.click(screen.getByTestId("pre-checkfold"));
    rerender(area(spot({ turnSeat: 1, seq: 2, toMatch: 0, street: 1 })));
    expect(pressed("pre-checkfold")).toBe("false");
    fireEvent.click(screen.getByTestId("pre-checkfold"));
    rerender(area(spot({ turnSeat: 1, seq: 0, toMatch: 0, street: 1, handId: "10" })));
    expect(pressed("pre-checkfold")).toBe("false");
    fireEvent.click(screen.getByTestId("pre-check"));
    rerender(area(spot({ turnSeat: 1, seq: 1, toMatch: 2, street: 1, handId: "10" })));
    expect(screen.queryByTestId("pre-queued")).toBeNull();
  });
});

// The server publishes the new street as soon as the betting closes; the board grows later, when the deal is confirmed.
describe("a queued pre-action never survives a new board card", () => {
  const onStreet = (s: PublicTableState, street: number, cards: number): PublicTableState => ({ ...s, hand: { ...s.hand!, street, board: [1, 2, 3, 4, 5].slice(0, cards) } });
  const waitingAt = (street: number, cards: number): PublicTableState => onStreet(spot({ turnSeat: 1, seq: 1, toMatch: 2 }), street, cards);
  const dealingAt = (street: number, cards: number): PublicTableState => {
    const s = waitingAt(street, cards);
    return { ...s, hand: { ...s.hand!, turn: null } };
  };

  it("is dropped when a card lands before my turn", () => {
    const onAct = vi.fn();
    const { rerender } = render(area(waitingAt(1, 3), onAct));
    fireEvent.click(screen.getByTestId("pre-callany"));
    expect(pressed("pre-callany")).toBe("true");
    rerender(area(onStreet(spot({ turnSeat: 0, seq: 2, toMatch: 2 }), 1, 4), onAct));
    expect(onAct).not.toHaveBeenCalled();
    rerender(area(onStreet(spot({ turnSeat: 1, seq: 3, toMatch: 2 }), 1, 4), onAct));
    expect(screen.queryByTestId("pre-queued")).toBeNull();
  });

  it("is dropped when the board changes while I still wait", () => {
    const onAct = vi.fn();
    const { rerender } = render(area(waitingAt(1, 3), onAct));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(area(waitingAt(1, 4), onAct));
    expect(pressed("pre-callany")).toBe("false");
    expect(screen.queryByTestId("pre-queued")).toBeNull();
  });

  it("is sent as before when it was made on the street's full board", () => {
    const onAct = vi.fn();
    const { rerender } = render(area(waitingAt(2, 4), onAct));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(area(onStreet(spot({ turnSeat: 0, seq: 2, toMatch: 2 }), 2, 4), onAct));
    expect(onAct).toHaveBeenCalledWith(2, 0n, { handId: "9", seq: 2 }, true);
  });

  it.each([
    { street: 1, cards: 0 },
    { street: 2, cards: 3 },
    { street: 3, cards: 4 },
  ])("stays on the page but cannot be used while street $street has $cards cards", ({ street, cards }) => {
    // A bet to match, so that Fold is held back by the deal alone; a free check is checked in the second pass.
    for (const toMatch of [2, 0]) {
      const dealing = onStreet(dealingAt(street, cards), street, cards);
      const at = (s: PublicTableState): PublicTableState => ({ ...s, hand: { ...s.hand!, betToMatch: w(toMatch) } });
      const ids = toMatch > 0 ? ["pre-fold", "pre-checkfold", "pre-call", "pre-callany"] : ["pre-checkfold", "pre-check", "pre-callany"];
      const { rerender, unmount } = render(area(at(dealing)));
      for (const id of ids) {
        const button = screen.getByTestId(id) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        fireEvent.click(button);
        expect(pressed(id)).toBe("false");
        expect(screen.queryByTestId("pre-queued")).toBeNull();
      }
      expect(screen.getByTestId("turn-indicator").textContent).toBe("Dealing…");
      rerender(area(at(waitingAt(street, street + 2))));
      for (const id of ids) {
        expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(false);
        fireEvent.click(screen.getByTestId(id));
        expect(pressed(id)).toBe("true");
        expect(screen.getByTestId("pre-queued")).toBeTruthy();
      }
      unmount();
    }
  });
});

describe("the queued action", () => {
  it("fires once for its turn, however often the page renders with a new handler", () => {
    const calls = vi.fn();
    const { rerender } = render(area(spot({ turnSeat: 1, seq: 1, toMatch: 2 })));
    fireEvent.click(screen.getByTestId("pre-call"));
    for (let i = 0; i < 5; i++) rerender(area(spot({ turnSeat: 0, seq: 2, toMatch: 2 }), () => calls(i)));
    expect(calls.mock.calls).toEqual([[0]]);
  });

  it("Call any calls a changed amount, and Fold folds to a bet", () => {
    const onAct = vi.fn();
    const { rerender } = render(area(spot({ turnSeat: 1, seq: 1, toMatch: 2 }), onAct));
    fireEvent.click(screen.getByTestId("pre-callany"));
    rerender(area(spot({ turnSeat: 0, seq: 2, toMatch: 6 }), onAct));
    expect(onAct).toHaveBeenLastCalledWith(2, 0n, { handId: "9", seq: 2 }, true);
    rerender(area(spot({ turnSeat: 1, seq: 3, toMatch: 9 }), onAct));
    fireEvent.click(screen.getByTestId("pre-fold"));
    rerender(area(spot({ turnSeat: 0, seq: 4, toMatch: 9 }), onAct));
    expect(onAct).toHaveBeenLastCalledWith(0, 0n, { handId: "9", seq: 4 }, true);
  });

  it("has the checkbox look, and Fold cannot be queued while a check is free", () => {
    render(area(spot({ turnSeat: 1, seq: 1, toMatch: 0 })));
    const button = screen.getByTestId("pre-checkfold");
    expect(button.className).toBe("tp-preact");
    fireEvent.click(button);
    expect(button.className).toBe("tp-preact on");
    expect(button.querySelector(".box")).not.toBeNull();
    expect((screen.getByTestId("pre-fold") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("a repeated refusal", () => {
  it("reaches the bar as a number, so the same text ends a second pending click", () => {
    const state = spot({ turnSeat: 0, seq: 2, toMatch: 2 });
    const at = (seq: number) => <ActionArea state={state} mySeat={0} nowMs={Date.now()} hint="" refusal="The table refused that." refusalSeq={seq} onAct={() => {}} />;
    const { rerender } = render(at(1));
    fireEvent.click(screen.getByTestId("act-call"));
    expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("true");
    rerender(at(2));
    expect(screen.getByTestId("action-bar").getAttribute("data-pending")).toBe("false");
  });
});

describe("the turn line", () => {
  it("stays in the page but out of sight on my turn only", () => {
    const { rerender } = render(area(spot({ turnSeat: 1, seq: 1, toMatch: 2 })));
    expect(screen.getByTestId("turn-indicator").className).not.toContain("sr-only");
    rerender(area(spot({ turnSeat: 0, seq: 2, toMatch: 2 })));
    expect(screen.getByTestId("turn-indicator").className).toContain("sr-only");
    expect(screen.getByTestId("turn-indicator").textContent).toContain("to act (you), 30s left");
  });

  it("counts down by itself when the page does not render again", () => {
    vi.useFakeTimers();
    render(area(spot({ turnSeat: 1, seq: 1, toMatch: 2 })));
    act(() => void vi.advanceTimersByTime(10_000));
    expect(screen.getByTestId("turn-indicator").textContent).toContain("20s left");
  });
});

describe("the hand's name leads to the hand kinds", () => {
  const named = (onHandRanks?: () => void) => <ActionArea state={spot({ turnSeat: 1, seq: 1, toMatch: 2 })} mySeat={0} nowMs={Date.now()} hint="" ownHandName="Pair of kings" onHandRanks={onHandRanks} onAct={() => {}} />;

  it("is a button that asks for them once per press, with the same words", () => {
    const onHandRanks = vi.fn();
    render(named(onHandRanks));
    const name = screen.getByRole("button", { name: "Pair of kings: see which hand wins" });
    expect(name).toBe(screen.getByTestId("own-hand-name"));
    expect(name.getAttribute("type")).toBe("button");
    expect(name.textContent).toBe("Pair of kings");
    fireEvent.click(name);
    expect(onHandRanks).toHaveBeenCalledTimes(1);
  });

  it("is plain text where there is nowhere to go", () => {
    render(named());
    expect(screen.getByTestId("own-hand-name").tagName).toBe("DIV");
  });
});
