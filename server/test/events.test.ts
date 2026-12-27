// PLAN §3.18: the stored events and `GET /api/events`.
import { eventMoment, type ApiResponse, type EventView } from "@telcoinpoker/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { EventRefused, eventsRepo, type PlanInput } from "../src/repos/events";
import { playersRepo } from "../src/repos/players";
import { addr, freshDb, testConfig } from "./helpers";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = Date.UTC(2026, 11, 27, 12, 0);
const STARTS = NOW + 3 * 60 * MIN;

const open: PlanInput = { table: 1, kind: "open", name: "Friday night", startsAtMs: STARTS, createdBy: "admin" };
const tournament: PlanInput = { table: 9, kind: "tournament", name: "Sunday cup", startsAtMs: STARTS, createdBy: "admin" };

const refused = async (run: Promise<unknown>): Promise<string> => {
  const error = await run.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(EventRefused);
  return (error as EventRefused).code;
};

let db: Db;
beforeEach(async () => {
  db = await freshDb();
});
afterEach(async () => {
  await db.close();
});

describe("the events repo", () => {
  it("plans with the defaults: no new players from one hour before, or blinds of 8 minutes and three players", async () => {
    const repo = eventsRepo(db);
    expect(await repo.plan(open, NOW)).toMatchObject({
      table: 1,
      kind: "open",
      name: "Friday night",
      startsAtMs: STARTS,
      closesAtMs: STARTS - 60 * MIN,
      createdAtMs: NOW,
      levelMinutes: null,
      minPlayers: null,
      results: [],
      winner: null,
    });
    expect(await repo.plan(tournament, NOW)).toMatchObject({ closesAtMs: NOW, levelMinutes: 8, minPlayers: 3 });
  });

  it.each([
    ["at_once", NOW],
    ["ten_minutes", STARTS - 10 * MIN],
  ] as const)("closes %s", async (closes, closesAtMs) => {
    expect((await eventsRepo(db).plan({ ...open, closes }, NOW)).closesAtMs).toBe(closesAtMs);
  });

  it.each([
    ["a name of 41 characters", { ...open, name: "x".repeat(41) }],
    ["an empty name", { ...open, name: "  " }],
    ["a time that has passed", { ...open, startsAtMs: NOW }],
    ["a tournament on a cash table", { ...tournament, table: 1 }],
    ["a cash table's opening on a tournament table", { ...open, table: 9 }],
    ["levels of 7 minutes", { ...tournament, levelMinutes: 7 }],
    ["one player", { ...tournament, minPlayers: 1 }],
    ["seven players", { ...tournament, minPlayers: 7 }],
  ])("refuses %s", async (_what, input) => {
    expect(await refused(eventsRepo(db).plan(input as PlanInput, NOW))).toBe("BAD_EVENT");
  });

  it("keeps one event per table that is still to come or running", async () => {
    const repo = eventsRepo(db);
    const first = await repo.plan(open, NOW);
    expect(await refused(repo.plan({ ...open, startsAtMs: STARTS + DAY }, NOW))).toBe("TABLE_BUSY");
    await repo.plan({ ...open, table: 2 }, NOW);
    await repo.callOff(first.id, "Host is away.", NOW);
    await repo.plan(open, NOW);
    // The opening has passed: the table is free for the next one, and the old one counts as finished at its time.
    await repo.plan({ ...open, startsAtMs: STARTS + DAY }, STARTS);
    expect(await db.query("select finished_at is not null as done from table_events where table_id = 1 and called_off_at is null order by starts_at")).toEqual([
      { done: true },
      { done: false },
    ]);
  });

  it("frees a tournament table whose tournament never started", async () => {
    const repo = eventsRepo(db);
    await repo.plan(tournament, NOW);
    expect(await refused(repo.plan({ ...tournament, startsAtMs: STARTS + DAY }, STARTS + 9 * MIN))).toBe("TABLE_BUSY");
    await repo.plan({ ...tournament, startsAtMs: STARTS + DAY }, STARTS + 10 * MIN);
    expect((await repo.list(STARTS + 10 * MIN))[0]).toMatchObject({ calledOffAtMs: STARTS + 10 * MIN, callOffReason: "Not enough players." });
  });

  it("moves and calls off until the time, and not after", async () => {
    const repo = eventsRepo(db);
    const { id } = await repo.plan(open, NOW);
    expect(await repo.move(id, { startsAtMs: STARTS + DAY, closes: "ten_minutes" }, NOW)).toMatchObject({
      startsAtMs: STARTS + DAY,
      closesAtMs: STARTS + DAY - 10 * MIN,
    });
    expect(await refused(repo.move(id, { startsAtMs: STARTS + 2 * DAY, closes: "hour" }, STARTS + DAY))).toBe("TOO_LATE");
    expect(await refused(repo.callOff(id, "late", STARTS + DAY))).toBe("TOO_LATE");
    expect(await refused(repo.move(999, { startsAtMs: STARTS + 2 * DAY, closes: "hour" }, NOW))).toBe("NOT_FOUND");
  });

  it("records the start, the places and the end, and names the winner", async () => {
    const repo = eventsRepo(db);
    await playersRepo(db).createProfile(addr(1), "Winner", "US");
    const { id } = await repo.plan(tournament, NOW);
    expect(await repo.markStarted(id, STARTS)).toBe(true);
    expect(await repo.markStarted(id, STARTS + 1)).toBe(false);
    expect(await refused(repo.callOff(id, "no", STARTS + MIN))).toBe("TOO_LATE");
    await repo.writeResults(id, [{ address: addr(2).toUpperCase().replace("0X", "0x"), place: 2, reason: "out_of_chips", chipsWei: 0n, atMs: STARTS + MIN }]);
    await repo.writeResults(id, [{ address: addr(1), place: 1, reason: "won", chipsWei: 200n, atMs: STARTS + 2 * MIN }]);
    expect(await repo.markFinished(id, STARTS + 2 * MIN)).toBe(true);
    expect(await repo.list(STARTS + 3 * MIN)).toMatchObject([
      {
        startedAtMs: STARTS,
        finishedAtMs: STARTS + 2 * MIN,
        winner: "Winner",
        results: [
          { place: 1, username: "Winner", reason: "won", chips: "200", atMs: STARTS + 2 * MIN },
          { place: 2, username: "", reason: "out_of_chips", chips: "0", atMs: STARTS + MIN },
        ],
      },
    ]);
  });

  // A reader that restarts just after the time still has to see it: the bot's "is open" post, the server's tournament.
  it("keeps an opening as open, and a tournament in its grace, when read after the start", async () => {
    const repo = eventsRepo(db);
    await repo.plan(open, NOW);
    await repo.plan(tournament, NOW);
    const states = async (now: number) => (await repo.list(now)).map((e) => [e.table, eventMoment(e, now).state]);
    for (const late of [1_000, 5 * MIN]) {
      expect(await states(STARTS + late)).toEqual([
        [1, "open"],
        [9, "seating"],
      ]);
    }
    // Also once the next opening was planned, which writes the old one down as finished.
    await repo.plan({ ...open, startsAtMs: STARTS + DAY }, STARTS + MIN);
    expect((await states(STARTS + 5 * MIN)).filter(([table]) => table === 1)).toEqual([
      [1, "open"],
      [1, "planned"],
    ]);
  });

  it("lists what ended or was called off for 24 hours", async () => {
    const repo = eventsRepo(db);
    await repo.plan(open, NOW);
    const off = await repo.plan({ ...open, table: 2 }, NOW);
    await repo.callOff(off.id, "Host is away.", NOW);
    const tables = async (now: number) => (await repo.list(now)).map((e) => e.table);
    expect(await tables(NOW + DAY - 1)).toEqual([1, 2]);
    expect(await tables(NOW + DAY)).toEqual([1]);
    expect(await tables(STARTS + DAY - 1)).toEqual([1]);
    expect(await tables(STARTS + DAY)).toEqual([]);
  });
});

describe("GET /api/events", () => {
  it("answers anyone, keeps the answer a few seconds and names no address", async () => {
    let now = NOW;
    const app = await buildApp({ config: testConfig(), db, now: () => new Date(now) });
    try {
      const read = async (): Promise<{ raw: string; events: EventView[] }> => {
        const res = await app.inject({ method: "GET", url: "/api/events" });
        expect(res.statusCode).toBe(200);
        expect(res.headers["x-ratelimit-limit"]).toBe("300");
        const body = res.json() as ApiResponse<EventView[]>;
        if (!body.success) throw new Error("not a success");
        return { raw: res.body, events: body.data };
      };
      expect((await read()).events).toEqual([]);
      await eventsRepo(db).plan(open, NOW);
      now = NOW + 4_999;
      expect((await read()).events).toEqual([]);
      now = NOW + 5_000;
      const { raw, events } = await read();
      expect(events).toMatchObject([{ table: 1, name: "Friday night" }]);
      expect(raw).not.toMatch(/0x|admin/);
    } finally {
      await app.close();
    }
  });
});
