import { describe, expect, it } from "vitest";
import { MINUTE, openEvent, START, tournament } from "./fixtures";
import { blindLevel, closedToNew, clockText, dayTimeText, isNotYet, justOpened, lobbyListed, nextGames, ordinal, playersLeft, tileText } from "./model";

const rules = { minBuyIn: "1000000", maxBuyIn: "20000000" };

describe("countdown words", () => {
  it("counts minutes and seconds, then hours, and never below zero", () => {
    expect(clockText(42 * MINUTE + 10_000)).toBe("42:10");
    expect(clockText(9 * MINUTE + 39_001)).toBe("09:40");
    expect(clockText(62 * MINUTE + 10_000)).toBe("1:02:10");
    expect(clockText(-5)).toBe("00:00");
  });

  it("names the day and time in the reader's zone when it is more than a day off", () => {
    expect(dayTimeText(START, START - 2 * 24 * 60 * MINUTE, "UTC")).toBe("Sat 8:00 PM");
    expect(dayTimeText(START, START - 2 * 24 * 60 * MINUTE, "America/New_York")).toBe("Sat 3:00 PM");
    expect(dayTimeText(START, START - 8 * 24 * 60 * MINUTE, "UTC")).toBe("Sat, Jan 9, 8:00 PM");
  });

  it("writes a tile's line for each state", () => {
    expect(tileText(openEvent(), START - 42 * MINUTE - 10_000)).toBe("Opens in 42:10");
    expect(tileText(openEvent(), START - 2 * 24 * 60 * MINUTE)).toMatch(/^Opens \w{3} \d/);
    expect(tileText(tournament(), START - 30 * MINUTE)).toBe("Starts in 30:00");
    expect(tileText(tournament(), START - 9 * MINUTE)).toBe("Seats are open. Starts in 09:00");
    expect(tileText(tournament(), START + MINUTE)).toBe("Seats are open. Waiting for players");
    expect(tileText(tournament({ startedAtMs: START }), START + MINUTE)).toBe("Running");
  });
});

describe("who may sit", () => {
  it("is closed from the closing time to the start, and also while the time is not known", () => {
    expect(closedToNew(openEvent(), START - 61 * MINUTE)).toBe(false);
    expect(closedToNew(openEvent(), START - 59 * MINUTE)).toBe(true);
    expect(closedToNew(openEvent(), START)).toBe(false);
    expect(closedToNew(openEvent(), null)).toBe(true);
    expect(closedToNew(null, START)).toBe(false);
    expect(closedToNew(undefined, START)).toBe(false);
  });

  it("opens a tournament's table in its seating time only", () => {
    expect(closedToNew(tournament(), START - 11 * MINUTE)).toBe(true);
    expect(closedToNew(tournament(), START - 10 * MINUTE)).toBe(false);
    expect(closedToNew(tournament({ startedAtMs: START }), START + 1)).toBe(true);
  });

  it("knows the server's not-yet refusal, only near the opening", () => {
    const message = "This table opens at 2027-01-09 20:00 UTC. No new players until then.";
    expect(isNotYet(message)).toBe(true);
    expect(isNotYet("Not enough chips.")).toBe(false);
    expect(justOpened(openEvent(), START + 2_000)).toBe(true);
    expect(justOpened(openEvent(), START - 2_000)).toBe(true);
    expect(justOpened(openEvent(), START + 5 * MINUTE)).toBe(false);
    expect(justOpened(tournament(), START - 10 * MINUTE + 1_000)).toBe(true);
  });
});

describe("the lobby's list and strip", () => {
  it("shows a tournament table only while a game is ahead or running there, or somebody is still seated", () => {
    const seat = { seat: 0, username: "me" };
    expect(lobbyListed({ id: 9, event: null, seats: [] }, START)).toBe(false);
    expect(lobbyListed({ id: 9, event: tournament(), seats: [] }, START - MINUTE)).toBe(true);
    // Whoever it is: the reader, another player or nobody signed in looking on.
    expect(lobbyListed({ id: 9, event: null, seats: [seat] }, START)).toBe(true);
    expect(lobbyListed({ id: 3, event: null, seats: [] }, START)).toBe(true);
    // An older server sends no field: nothing changes.
    expect(lobbyListed({ id: 9, seats: [] }, START)).toBe(true);
  });

  it("lists the next three games by their start and counts the rest", () => {
    const tables = [5, 3, 1, 4, 2].map((n) => ({ id: n, name: `Table ${n}`, event: openEvent({ id: n, table: n, startsAtMs: START + n * MINUTE, closesAtMs: START }) }));
    const { shown, more } = nextGames([...tables, { id: 6, name: "Table 6", event: null }], START);
    expect(shown.map((g) => g.id)).toEqual([1, 2, 3]);
    expect(more).toBe(2);
    expect(nextGames([{ id: 1, name: "Table 1", event: openEvent() }], START).shown).toEqual([]);
    // A game that is running is still in the strip.
    expect(nextGames([{ id: 9, name: "Table 9", event: tournament({ startedAtMs: START }) }], START + MINUTE).shown).toHaveLength(1);
  });
});

describe("a tournament at the table", () => {
  it("counts the level from the first hand and doubles up to the cap", () => {
    const running = tournament({ startedAtMs: START });
    expect(blindLevel(running, rules, START + 1_000)).toEqual({ level: 1, next: { small: 10_000n, big: 20_000n }, inMs: 8 * MINUTE - 1_000 });
    expect(blindLevel(running, rules, START + 17 * MINUTE)).toEqual({ level: 3, next: { small: 40_000n, big: 80_000n }, inMs: 7 * MINUTE });
    expect(blindLevel(running, rules, START + 60 * MINUTE)?.next).toBeNull();
    expect(blindLevel(tournament(), rules, START)).toBeNull();
  });

  it("counts the players with chips or still in the hand, and words a place", () => {
    const seats = [{ stack: "5", inHand: true, folded: false }, { stack: "0", inHand: true, folded: false }, { stack: "0", inHand: false, folded: false }];
    expect(playersLeft(seats)).toBe(2);
    expect([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st"]);
  });
});
