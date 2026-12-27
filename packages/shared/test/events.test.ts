// PLAN §3.18: the state of a scheduled table or tournament follows from its record and the time.
import { describe, expect, it } from "vitest";
import {
  eventMoment,
  eventViewSchema,
  LEVEL_MINUTES,
  SEATING_MS,
  START_GRACE_MS,
  takesNewPlayers,
  tournamentStartStack,
  type EventView,
} from "../src/api/events.js";

const MIN = 60_000;
const STARTS = 1_000 * 60 * MIN;
const CLOSES = STARTS - 60 * MIN;

const event = (extra: Partial<EventView> = {}): EventView => ({
  id: 1,
  table: 3,
  kind: "open",
  name: "Friday",
  startsAtMs: STARTS,
  closesAtMs: CLOSES,
  createdAtMs: 0,
  startedAtMs: null,
  finishedAtMs: null,
  calledOffAtMs: null,
  callOffReason: null,
  levelMinutes: null,
  minPlayers: null,
  winner: null,
  results: [],
  ...extra,
});
const tournament = (extra: Partial<EventView> = {}): EventView =>
  event({ table: 9, kind: "tournament", closesAtMs: CLOSES, levelMinutes: 8, minPlayers: 3, ...extra });

describe("a table that opens at a set time", () => {
  it.each([
    [CLOSES - 1, "planned", CLOSES, true],
    [CLOSES, "closed", STARTS, false],
    [STARTS - 1, "closed", STARTS, false],
    [STARTS, "open", null, true],
  ] as const)("at %i is %s", (now, state, nextAtMs, takes) => {
    expect(eventMoment(event(), now)).toEqual({ state, nextAtMs });
    expect(takesNewPlayers(event(), now)).toBe(takes);
  });

  it("is called off or finished once the record says so, whatever the time", () => {
    for (const now of [0, CLOSES, STARTS + MIN]) {
      expect(eventMoment(event({ calledOffAtMs: 1 }), now)).toEqual({ state: "called_off", nextAtMs: null });
      expect(eventMoment(event({ finishedAtMs: STARTS }), now)).toEqual({ state: "finished", nextAtMs: null });
      expect(takesNewPlayers(event({ calledOffAtMs: 1 }), now)).toBe(true);
    }
  });
});

describe("a tournament", () => {
  const seats = STARTS - SEATING_MS;
  const late = STARTS + START_GRACE_MS;

  it.each([
    [CLOSES - 1, "planned", CLOSES, false],
    [CLOSES, "closed", seats, false],
    [seats - 1, "closed", seats, false],
    [seats, "seating", STARTS, true],
    [STARTS - 1, "seating", STARTS, true],
    [STARTS, "seating", late, true],
    [late - 1, "seating", late, true],
    [late, "called_off", null, true],
  ] as const)("not yet started, at %i is %s", (now, state, nextAtMs, takes) => {
    expect(eventMoment(tournament(), now)).toEqual({ state, nextAtMs });
    expect(takesNewPlayers(tournament(), now)).toBe(takes);
  });

  it("runs from the recorded first hand, also past the grace, and takes nobody", () => {
    const started = tournament({ startedAtMs: STARTS });
    for (const now of [STARTS, late, late + 60 * MIN]) {
      expect(eventMoment(started, now)).toEqual({ state: "running", nextAtMs: null });
      expect(takesNewPlayers(started, now)).toBe(false);
    }
    expect(eventMoment({ ...started, finishedAtMs: late }, late).state).toBe("finished");
  });

  it("starts everybody with the table's smallest buy-in and offers 5, 8 or 10 minute levels", () => {
    expect(tournamentStartStack(10_000n)).toBe(10_000n);
    expect(LEVEL_MINUTES).toEqual([5, 8, 10]);
  });
});

describe("the event view", () => {
  it("reads what the server sends and refuses a name over 40 characters", () => {
    const view = tournament({ winner: "alice", results: [{ place: 1, username: "alice", reason: "won", chips: "100", atMs: 1 }] });
    expect(eventViewSchema.parse(view)).toEqual(view);
    expect(eventViewSchema.safeParse({ ...view, name: "x".repeat(41) }).success).toBe(false);
  });
});
