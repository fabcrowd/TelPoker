import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clockText, keyChip } from "../../lib/table/topBarInfo";
import { potOddsPercent } from "../../lib/table/odds";
import { handTitle } from "../../lib/table/handName";
import { bandLayout, boxesIntersect } from "../../lib/table/layout";
import { emptyTracker, trackState } from "../../lib/table/actionLog";
import { tableState } from "../../lib/table/fixtures";
import { ActionArea } from "./ActionArea";
import { CompactLog } from "./ActionLog";
import { SeatView, type SeatViewProps } from "./SeatView";

afterEach(cleanup);
const E = 10n ** 18n;
const w = (n: number): string => (BigInt(n) * E).toString();

describe("reference helpers", () => {
  it("pot odds are the call over the pot after calling", () => {
    expect(potOddsPercent(400n, 1850n)).toBe("17.7%");
    expect(potOddsPercent(0n, 10n)).toBeNull();
  });
  it("names my hand as a title", () => {
    expect(handTitle([11, 24, 0, 3, 5, 20, 35])).toBe("Pair of kings");
    expect(handTitle([1, 2])).toBeNull();
  });
  it("session key chip: days and hours, amber under an hour, renew when it needs renewal", () => {
    const now = 1_000_000;
    expect(keyChip("ready", BigInt(now + 6 * 86400 + 23 * 3600 + 5), now)?.text).toBe("Session key 6d 23h");
    expect(keyChip("ready", BigInt(now + 42 * 60), now)).toEqual({ text: "Session key 42m", short: "Key 42m", tone: "amber" });
    expect(keyChip("expired", 5n, now)?.tone).toBe("renew");
    expect(keyChip("ready", BigInt(now - 5), now)?.tone).toBe("renew");
    expect(keyChip(null, null, now)).toBeNull();
  });
  it("formats the countdown as m:ss", () => {
    expect(clockText(14)).toBe("0:14");
    expect(clockText(75)).toBe("1:15");
  });
  it("the band's three columns never overlap at 1280, 1440 and 1920", () => {
    for (const width of [1236, 1396, 1540]) {
      const b = bandLayout(width);
      expect(b.mode).toBe("column");
      expect(boxesIntersect(b.log, b.main) || boxesIntersect(b.main, b.right) || boxesIntersect(b.log, b.right)).toBe(false);
      expect(b.right.x + b.right.w).toBeLessThanOrEqual(width);
    }
  });
});

describe("Your hand block", () => {
  const legal = { fold: true, check: false, call: w(4), raiseMin: null, raiseMax: null };
  // "To win" is added up from the seats, so they hold the 18 the pot says.
  const seats = tableState().seats.map((x, i) => ({ ...x, committed: w(i === 0 ? 7 : 11) }));
  const turnState = (seat: number) => ({ ...tableState(), seats, hand: { handId: "9", stage: "betting" as const, buttonSeat: 0, street: 1, board: [], pot: w(18), betToMatch: w(4), turn: { seat, seq: 2, legal, deadlineMs: Date.now() + 30000 } } });

  it("shows the hand name, what to call to win what, and the pot odds on my turn with a call", () => {
    render(<ActionArea state={turnState(0)} mySeat={0} nowMs={Date.now()} hint="" ownHandName="Pair of kings" onAct={vi.fn()} />);
    expect(screen.getByTestId("own-hand-name").textContent).toBe("Pair of kings");
    expect(screen.getByTestId("to-call").textContent).toBe("4.00 to win 18.00");
    expect(screen.getByTestId("pot-odds").textContent).toBe("18.1%");
  });
  it("shows no call lines when it is not my turn", () => {
    render(<ActionArea state={turnState(1)} mySeat={0} nowMs={Date.now()} hint="" ownHandName="Pair of kings" onAct={vi.fn()} />);
    expect(screen.queryByTestId("to-call")).toBeNull();
  });
});

describe("seat chrome", () => {
  const seat = tableState().seats[0];
  const base: SeatViewProps = { seatNo: 0, at: [0, 0], side: "c", seat, isHero: true, isTurn: true, clock: 0.5, clockLow: false, pendingBuyIn: false, pendingLeave: false, canSit: false, minBuyIn: "0", won: null, onSit: vi.fn(), seconds: 74 };
  it("the hero plate says YOUR TURN with m:ss", () => {
    render(<SeatView {...base} />);
    expect(screen.getByTestId("hero-turn").textContent).toContain("YOUR TURN");
    expect(screen.getByTestId("hero-clock").textContent).toBe("1:14");
  });
  it("a folded seat reads FOLD visibly and still contains Folded for the runner", () => {
    render(<SeatView {...base} isHero={false} isTurn={false} seat={{ ...seat!, folded: true }} />);
    expect(document.querySelector(".tp-act.fold")?.textContent).toBe("Folded");
    expect(document.querySelector(".is-folded")).not.toBeNull();
  });
});

describe("compact hand log", () => {
  it("shows the last three confirmed actions", () => {
    let t = trackState(emptyTracker(), tableState({ hand: { handId: "1", stage: "betting", buttonSeat: 0, street: 0, board: [], pot: "0", betToMatch: "0", turn: null } }));
    const mk = (n: number) => ({ type: "action" as const, seat: 0, username: "u" + n, tag: { kind: "call" as const, text: "Call " + n } });
    t = { ...t, entries: [mk(1), mk(2), mk(3), mk(4)] };
    render(<CompactLog tracker={t} />);
    const lines = screen.getByTestId("compact-log-lines").querySelectorAll("li");
    expect(lines).toHaveLength(3);
    expect(lines[0]?.textContent).toContain("u2");
  });
});
