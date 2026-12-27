// PLAN §3.18: the dashboard's page "Games", on which the operator plans, moves and calls off.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AdminActions } from "../../src/admin/actions";
import { buildAdminApp } from "../../src/admin/app";
import { SCRIPT } from "../../src/admin/assets";
import { EVENTS_SCRIPT } from "../../src/admin/events/script";
import { MODULES } from "../../src/admin/modules";
import type { LiveTable, ServerStatus } from "../../src/admin/serverStatus";
import type { Db } from "../../src/db/types";
import { eventsRepo } from "../../src/repos/events";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const ORIGIN = "https://site.example";
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 27, 12, 0);
/** 2026-12-27 15:00 UTC. */
const STARTS = NOW + 3 * HOUR;

const live = (id: number, seats: LiveTable["seats"] = [], blinds: [string, string] = ["5000000000000", "10000000000000"]): LiveTable => ({
  id, name: `Table ${id}`, smallBlind: blinds[0], bigBlind: blinds[1], maxSeats: 6, status: "running", handInPlay: false, pot: null,
  seats, stats: { handsSettled: 0, handsPerHour: null },
});
const seat = (n: number, username: string, bot = false) => ({ seat: n, username, stack: "1000000000000000", bot });
const status: ServerStatus = { ready: null, claimWei: null, tables: [live(1, [seat(0, "Alice"), seat(1, "Robo", true)]), live(2), live(8), live(9), live(10)] };

let db: Db;
let now = NOW;
beforeEach(async () => {
  db = await freshDb();
  now = NOW;
});
afterEach(async () => {
  await db.close();
});

const build = (change: { status?: ServerStatus; actions?: boolean; db?: Db; tableNumbers?: Map<number, number> } = {}) =>
  buildAdminApp({
    tableNumbers: change.tableNumbers,
    db: change.db ?? db,
    password: PASSWORD,
    serverUrl: "http://unused",
    houseBots: new Set<string>(),
    serverStatus: async () => change.status ?? status,
    actions: change.actions === false ? undefined : { log: new AdminActions(db), webOrigin: ORIGIN },
    modules: MODULES,
    now: () => now,
  });

const get = async (url: string, change?: Parameters<typeof build>[0]): Promise<string> => {
  const res = await build(change).inject({ url, headers: { authorization } });
  expect(res.statusCode).toBe(200);
  return res.body;
};

const post = (path: string, fields: Record<string, string>, origin: string | null = ORIGIN, change?: Parameters<typeof build>[0]) =>
  build(change).inject({
    method: "POST",
    url: path,
    headers: { authorization, "content-type": "application/x-www-form-urlencoded", ...(origin === null ? {} : { origin }) },
    payload: new URLSearchParams({ id: randomUUID(), ...fields }).toString(),
  });

const open = { kind: "open", table: "1", name: "Friday night", date: "2026-12-27", time: "15:00", utc: "", closes: "hour" };
const cup = { kind: "tournament", table: "9", name: "Sunday cup", date: "2026-12-27", time: "15:00", utc: "", levelMinutes: "8", minPlayers: "3" };

const events = async (): Promise<Record<string, unknown>[]> => db.query("select * from table_events order by id");
const actions = async (): Promise<{ kind: string; detail: string; operator: string }[]> => {
  const [table] = await db.query<{ there: boolean }>("select to_regclass('admin_actions') is not null as there");
  return table?.there ? db.query("select kind, detail, operator from admin_actions order by at, id") : [];
};
const location = async (res: ReturnType<typeof post>): Promise<string> => {
  const answer = await res;
  expect(answer.statusCode).toBe(303);
  return answer.headers.location as string;
};

describe("planning a game", () => {
  it("offers the two kinds, the cash tables for one and tables 9 and 10 for the other", async () => {
    const first = await get("/admin/events");
    expect(first).toContain('<a href="/admin/events" aria-current="page">Games</a>');
    expect(first).toContain("Open a table at a set time");
    expect(first).toContain("/admin/events?kind=tournament#plan");
    for (const table of [1, 2, 8]) expect(first).toContain(`<option value="${table}"`);
    expect(first).not.toContain('<option value="9"');
    expect(first).toContain('<option value="hour" selected>1 hour before</option>');
    expect(first).toContain("(UTC)");
    const second = await get("/admin/events?kind=tournament");
    expect(second).toContain('<option value="9"');
    expect(second).toContain('<option value="10"');
    expect(second).not.toContain('<option value="1"');
    expect(second).toContain('<option value="8" selected>8 minutes</option>');
    expect(second).toContain('<option value="3" selected>3 players</option>');
  });

  it("asks for a table's number when the server gives no list", async () => {
    const body = await get("/admin/events", { status: { ...status, tables: null } });
    expect(body).toMatch(/<input [^>]*name="table"/);
  });

  it("plans an opening in UTC without the script, and logs it", async () => {
    expect(await location(post("/admin/events/plan", open))).toBe("/admin/events?done=game-plan");
    expect(await events()).toMatchObject([{ table_id: 1, kind: "open", name: "Friday night", starts_at: new Date(STARTS), closes_at: new Date(STARTS - HOUR), created_by: "password:admin" }]);
    expect(await actions()).toEqual([{ kind: "game-plan", operator: "password:admin", detail: 'table 1, opening "Friday night", 2026-12-27 15:00 UTC' }]);
  });

  it("takes the script's UTC time before the date and time, which are then the operator's own", async () => {
    await location(post("/admin/events/plan", { ...open, time: "10:00", utc: String(STARTS) }));
    expect(await events()).toMatchObject([{ starts_at: new Date(STARTS) }]);
  });

  it("plans a tournament with its two settings", async () => {
    await location(post("/admin/events/plan", { ...cup, levelMinutes: "5", minPlayers: "2" }));
    expect(await events()).toMatchObject([{ table_id: 9, kind: "tournament", level_minutes: 5, min_players: 2 }]);
  });

  it("shows a table with a game ahead as taken", async () => {
    await location(post("/admin/events/plan", open));
    const body = await get("/admin/events");
    expect(body).toContain('<option value="1" disabled>Table 1, taken: Friday night</option>');
    expect(body).toContain('<option value="2"');
  });

  it.each([
    ["an empty name", { ...open, name: "  " }, "name", "The name takes 1 to 40 characters."],
    ["a long name", { ...open, name: "x".repeat(41) }, "name", "The name takes 1 to 40 characters."],
    ["a time that has passed", { ...open, time: "11:00" }, "time", "The time must be ahead."],
    ["no date", { ...open, date: "" }, "time", "Enter a date and a time."],
    ["a day that is not", { ...open, date: "2027-02-30" }, "time", "Enter a date and a time."],
    ["a time the script could not turn", { ...open, utc: "invalid" }, "time", "Enter a date and a time."],
    ["no table", { ...open, table: "" }, "table", "Choose a table."],
    ["a tournament on a cash table", { ...cup, table: "1" }, "table", "Tournaments are played on tables 9 and 10, and those take nothing else."],
    ["an opening on a tournament table", { ...open, table: "10" }, "table", "Tournaments are played on tables 9 and 10, and those take nothing else."],
    ["another level", { ...cup, levelMinutes: "7" }, "levelMinutes", "The blinds double every 5, 8, 10 minutes."],
    ["one player", { ...cup, minPlayers: "1" }, "minPlayers", "The least number of players is 2 to 6."],
  ] as const)("refuses %s, and says so at the field", async (_name, fields, field, text) => {
    const to = await location(post("/admin/events/plan", fields));
    expect(await events()).toEqual([]);
    expect(await actions()).toEqual([]);
    const body = await get(to);
    expect(body).toContain(`id="plan-${field}-error" role="alert">▲ ${text}</p>`);
    expect(body).toMatch(new RegExp(`name="${field === "time" ? "date" : field}"[^>]*aria-describedby="plan-${field}-error"`));
  });

  it("refuses a second game on a table, and keeps what was typed", async () => {
    await location(post("/admin/events/plan", open));
    const to = await location(post("/admin/events/plan", { ...open, name: "Again" }));
    const body = await get(to);
    expect(body).toContain('id="plan-table-error" role="alert">▲ That table already has an event.</p>');
    expect(body).toContain('value="Again"');
    expect(body).toContain('value="15:00"');
    expect(await events()).toHaveLength(1);
    expect(await actions()).toHaveLength(1);
  });

  it.each<[string, NonNullable<Parameters<typeof build>[0]>, string, string]>([
    ["a table that is not in service", { status }, "3", "That table is not in service. Choose another one."],
    ["a number that a replacement carries", { status: { ...status, tables: [live(2), live(11)] }, tableNumbers: new Map([[11, 1]]) }, "1", "Table 1 has been replaced. Choose table 1 (id 11)."],
    ["any table while the list cannot be read", { status: { ...status, tables: null } }, "1", "The list of tables could not be read, so nothing was planned. Try again."],
  ])("plans nothing for %s", async (_name, change, table, text) => {
    const to = await location(post("/admin/events/plan", { ...open, table }, ORIGIN, change));
    expect(await events()).toEqual([]);
    expect(await actions()).toEqual([]);
    expect(await get(to, change)).toContain(`id="plan-table-error" role="alert">▲ ${text}</p>`);
  });

  it("plans on the replacement's own id", async () => {
    const change = { status: { ...status, tables: [live(11)] }, tableNumbers: new Map([[11, 1]]) };
    expect(await location(post("/admin/events/plan", { ...open, table: "11" }, ORIGIN, change))).toBe("/admin/events?done=game-plan");
    expect(await events()).toMatchObject([{ table_id: 11 }]);
  });

  it("acts once on a form that is sent twice", async () => {
    const fields = { ...open, id: randomUUID() };
    for (let i = 0; i < 2; i++) expect(await location(post("/admin/events/plan", fields))).toBe("/admin/events?done=game-plan");
    expect(await events()).toHaveLength(1);
    expect(await actions()).toHaveLength(1);
  });

  it("takes a form from the site only, and offers none while actions are off", async () => {
    for (const path of ["plan", "move", "call-off"]) {
      for (const origin of [null, "https://evil.example"]) expect((await post(`/admin/events/${path}`, open, origin)).statusCode).toBe(403);
    }
    expect(await events()).toEqual([]);
    const body = await get("/admin/events", { actions: false });
    expect(body).not.toContain('method="post" action="/admin/events');
    expect(body).toContain("Actions are off until WEB_ORIGIN is set.");
  });

  it("escapes a name and a reason wherever they are shown", async () => {
    const attack = `"><script>x</script>`;
    await location(post("/admin/events/plan", { ...open, name: attack }));
    const pages = [await get("/admin/events"), await get("/admin"), await get("/admin/actions")];
    const [row] = await events();
    await location(post("/admin/events/call-off", { event: String(row?.id), reason: attack }));
    pages.push(await get("/admin/events"), await get("/admin/actions"));
    pages.push(await get(`/admin/events?refused=busy&name=${encodeURIComponent(attack)}&date=${encodeURIComponent(attack)}`));
    for (const body of pages) {
      expect(body).not.toContain("<script>x");
      expect(body).toContain("&quot;&gt;&lt;script&gt;x");
    }
  });
});

describe("coming up", () => {
  const plan = (input: Partial<Parameters<ReturnType<typeof eventsRepo>["plan"]>[0]> = {}) =>
    eventsRepo(db).plan({ table: 1, kind: "open", name: "Friday night", startsAtMs: STARTS, createdBy: "admin", ...input }, NOW);

  it("shows the countdown, the table, the state in words and how many are seated", async () => {
    await plan();
    const body = await get("/admin/events");
    expect(body).toContain(`data-until="${STARTS}">in 3 h 0 min</`);
    expect(body).toContain("2 seated (1 a house bot)");
    // Side by side, in one row.
    expect(body).toMatch(/<div class="actions"><details><summary>Move<span class="sr">[\s\S]*?<\/details><details><summary>Call off<span/);
    expect(body).toContain("Planned");
    now = STARTS - 30 * MIN;
    expect(await get("/admin/events")).toContain("Taking no new players");
  });

  it("moves an opening, with its closing time", async () => {
    const event = await plan();
    const to = await location(post("/admin/events/move", { event: String(event.id), date: "2026-12-28", time: "20:30", utc: "", closes: "ten_minutes" }));
    expect(to).toBe("/admin/events?done=game-move");
    const starts = Date.UTC(2026, 11, 28, 20, 30);
    expect(await events()).toMatchObject([{ starts_at: new Date(starts), closes_at: new Date(starts - 10 * MIN) }]);
    expect((await actions())[0]?.detail).toBe('table 1, opening "Friday night", moved to 2026-12-28 20:30 UTC');
  });

  it("calls off with a reason, once", async () => {
    const event = await plan();
    const fields = { event: String(event.id), reason: "No dealer tonight", id: randomUUID() };
    for (let i = 0; i < 2; i++) expect(await location(post("/admin/events/call-off", fields))).toBe("/admin/events?done=game-call-off");
    expect(await events()).toMatchObject([{ call_off_reason: "No dealer tonight" }]);
    expect(await actions()).toEqual([{ kind: "game-call-off", operator: "password:admin", detail: 'table 1, opening "Friday night", called off: No dealer tonight' }]);
  });

  it.each([
    ["an empty reason", "call-off", { reason: " " }, "reason", "Say why, in 1 to 200 characters."],
    ["a long reason", "call-off", { reason: "x".repeat(201) }, "reason", "Say why, in 1 to 200 characters."],
    ["a move into the past", "move", { date: "2026-12-27", time: "11:00", utc: "", closes: "hour" }, "time", "The time must be ahead."],
    ["a move without a time", "move", { date: "", time: "", utc: "", closes: "hour" }, "time", "Enter a date and a time."],
  ] as const)("refuses %s, and says so at the field", async (_name, path, fields, field, text) => {
    const event = await plan();
    const to = await location(post(`/admin/events/${path}`, { event: String(event.id), ...fields }));
    const body = await get(to);
    expect(body).toContain(`id="${path}-${event.id}-${field}-error" role="alert">▲ ${text}</p>`);
    expect(body).toContain("<details open>");
    expect(await actions()).toEqual([]);
  });

  it("refuses a change of an event that is gone or over", async () => {
    const event = await plan();
    const gone = await location(post("/admin/events/call-off", { event: "999", reason: "x" }));
    expect(await get(gone)).toContain("There is no such event.");
    now = STARTS;
    for (const to of [
      await location(post("/admin/events/call-off", { event: String(event.id), reason: "late" })),
      await location(post("/admin/events/move", { event: String(event.id), date: "2026-12-29", time: "10:00", utc: "", closes: "hour" })),
    ]) {
      expect(await get(to)).toContain("That event can no longer be changed.");
    }
    expect(await actions()).toEqual([]);
  });

  it("shows a running tournament's blinds, players and places, and offers no change", async () => {
    const event = await plan({ table: 9, kind: "tournament", name: "Sunday cup" });
    await eventsRepo(db).markStarted(event.id, STARTS);
    await db.query("insert into players (address, username, username_key, country) values ($1, 'Carol', 'carol', 'US')", [addr(3)]);
    await eventsRepo(db).writeResults(event.id, [{ address: addr(3), place: 3, reason: "out_of_chips", chipsWei: 0n, atMs: STARTS + MIN }]);
    now = STARTS + 20 * MIN;
    const tables = [live(9, [seat(0, "Alice"), seat(1, "Bob")], ["20000000000000", "40000000000000"])];
    const body = await get("/admin/events", { status: { ...status, tables } });
    expect(body).toContain("Running");
    expect(body).toContain("Blinds 200/400");
    expect(body).toContain("2 players left");
    expect(body).toMatch(/3\. Carol, out of chips/);
    expect(body).toContain("It has started, so it cannot be moved or called off.");
    expect(body).not.toContain('action="/admin/events/move"');
    expect(body).not.toContain('action="/admin/events/call-off"');
    const to = await location(post("/admin/events/call-off", { event: String(event.id), reason: "stop" }));
    expect(await get(to)).toContain("That event can no longer be changed.");
  });

  it("keeps a tournament that waits for players, to be called off but not moved", async () => {
    await plan({ table: 9, kind: "tournament", name: "Sunday cup" });
    now = STARTS + 5 * MIN;
    const body = await get("/admin/events");
    expect(body).toContain("Waiting for players");
    expect(body).toContain('action="/admin/events/call-off"');
    expect(body).not.toContain('action="/admin/events/move"');
  });
});

describe("past games and the overview", () => {
  const plan = (table: number, name: string, startsAtMs: number) =>
    eventsRepo(db).plan({ table, kind: table >= 9 ? "tournament" : "open", name, startsAtMs, createdBy: "admin" }, NOW);

  it("lists the last 20, with the winner and the places", async () => {
    const cupEvent = await plan(9, "Old cup", NOW + MIN);
    await eventsRepo(db).markStarted(cupEvent.id, NOW + MIN);
    await db.query("insert into players (address, username, username_key, country) values ($1, 'Carol', 'carol', 'US')", [addr(3)]);
    await eventsRepo(db).writeResults(cupEvent.id, [
      { address: addr(3), place: 1, reason: "won", chipsWei: 3_000_000_000_000_000n, atMs: NOW + 2 * MIN },
      { address: addr(4), place: 2, reason: "left", chipsWei: 0n, atMs: NOW + 2 * MIN },
    ]);
    await eventsRepo(db).markFinished(cupEvent.id, NOW + 2 * MIN);
    now = NOW + 3 * MIN;
    const body = await get("/admin/events");
    expect(body).toContain("Winner: Carol");
    expect(body).toContain("1. Carol, won, took 30,000 chips");
    expect(body).toContain("2. no profile, left");

    for (let i = 1; i <= 21; i++) {
      const event = await eventsRepo(db).plan({ table: 2, kind: "open", name: `Game number ${i}.`, startsAtMs: now + MIN, createdBy: "admin" }, now);
      expect(event.table).toBe(2);
      now += 2 * MIN;
    }
    const later = await get("/admin/events");
    expect(later).toContain("Game number 21.");
    expect(later).toContain("Game number 2.");
    // An opening whose time has passed did not "finish": planning the next one only freed its table.
    expect(later).toContain("<strong>Opened</strong>");
    expect(later).not.toContain("<strong>Finished</strong>");
    expect(later).not.toContain("Game number 1.");
    expect(later).not.toContain("Old cup");
  });

  it("names the next game on the overview", async () => {
    expect(await get("/admin")).toContain("No game is planned.");
    await plan(2, "Later", STARTS + HOUR);
    await plan(1, "Friday night", STARTS);
    const body = await get("/admin");
    expect(body).toContain("Next game: <strong>Friday night</strong>, table 1, <time ");
    expect(body).toContain(">2026-12-27 15:00 UTC</time>");
    expect(body).not.toContain("Later");
  });

  it("opens, and says so, when the games cannot be read", async () => {
    const broken: Db = { ...db, query: () => Promise.reject(new Error("down")) };
    expect(await get("/admin/events", { db: broken })).toContain("The games could not be read.");
    expect(await get("/admin", { db: broken })).toContain("The games could not be read.");
  });
});

describe("the page's script", () => {
  type When = (ms: number) => string;
  interface Plan {
    kind: string;
    table: string;
    startMs: number;
    nowMs: number;
    closes: string;
    levelMinutes: string;
    minPlayers: string;
  }
  const { localToUtc, summary } = new Function(`${EVENTS_SCRIPT}; return { localToUtc, summary };`)() as {
    localToUtc(date: string, time: string): number | null;
    summary(plan: Plan, when: When): string;
  };

  const inZone = <T>(zone: string, work: () => T): T => {
    const before = process.env.TZ;
    process.env.TZ = zone;
    try {
      return work();
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  };

  it("is part of the script the dashboard serves", () => {
    expect(SCRIPT).toContain(EVENTS_SCRIPT);
    expect(() => new Function(SCRIPT)).not.toThrow();
  });

  it("turns the operator's time into UTC across both changes of summer time", () => {
    inZone("America/New_York", () => {
      expect(localToUtc("2027-03-13", "20:00")).toBe(Date.UTC(2027, 2, 14, 1, 0));
      expect(localToUtc("2027-03-14", "20:00")).toBe(Date.UTC(2027, 2, 15, 0, 0));
      expect(localToUtc("2027-10-31", "20:00")).toBe(Date.UTC(2027, 10, 1, 0, 0));
      expect(localToUtc("2027-11-07", "20:00")).toBe(Date.UTC(2027, 10, 8, 1, 0));
      // The clocks jump from 2:00 to 3:00.
      expect(localToUtc("2027-03-14", "02:30")).toBeNull();
    });
    inZone("Europe/Berlin", () => expect(localToUtc("2027-03-28", "20:00")).toBe(Date.UTC(2027, 2, 28, 18, 0)));
    expect(localToUtc("2027-02-30", "20:00")).toBeNull();
    expect(localToUtc("", "20:00")).toBeNull();
  });

  const when: When = (ms) => new Date(ms).toISOString().slice(11, 16);
  const plan: Plan = { kind: "open", table: "Table 1", startMs: STARTS, nowMs: NOW, closes: "hour", levelMinutes: "8", minPlayers: "3" };

  it("says what will happen, with the three posts", () => {
    expect(summary(plan, when)).toBe("Table 1 opens at 15:00. It takes no new players from 14:00; people already seated may stay. Telegram posts at 14:00, 14:50 and 15:00.");
    expect(summary({ ...plan, closes: "at_once" }, when)).toContain("It takes no new players from now;");
    expect(summary({ ...plan, startMs: NOW + 30 * MIN }, when)).toBe(
      "Table 1 opens at 12:30. It takes no new players from now; people already seated may stay. Telegram posts at once (30 minutes to go), 12:20 and 12:30.",
    );
    expect(summary({ ...plan, startMs: NOW + 5 * MIN, closes: "ten_minutes" }, when)).toContain("Telegram posts at once (5 minutes to go) and 12:05.");
    expect(summary({ ...plan, startMs: NOW }, when)).toBe("That time has passed.");
    const tournament = summary({ ...plan, kind: "tournament", table: "Table 9" }, when);
    for (const text of ["Seats open on Table 9 at 14:50", "at 15:00", "at least 3 players", "every 8 minutes", "Telegram posts at 14:00, 14:50 and 15:00, and one with the winner."]) expect(tournament).toContain(text);
  });
});
