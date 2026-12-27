// TABLE_NUMBERS: a replacement table is said by the number people know, with its id beside it.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AdminActions } from "../../src/admin/actions";
import { buildAdminApp } from "../../src/admin/app";
import { loadAdminEnv } from "../../src/admin/env";
import { MODULES } from "../../src/admin/modules";
import type { LiveTable, ServerStatus } from "../../src/admin/serverStatus";
import { tableLabel } from "../../src/admin/tables";
import type { Db } from "../../src/db/types";
import { eventsRepo } from "../../src/repos/events";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const ORIGIN = "https://site.example";
const NOW = Date.UTC(2026, 11, 27, 12, 0);
const NUMBERS = new Map([[11, 1], [17, 8]]);
const LEDGER = `0x${"1e".repeat(20)}`;

describe("the setting", () => {
  const load = (TABLE_NUMBERS?: string) => loadAdminEnv({ DATABASE_URL: "postgres://u:p@h/d", ADMIN_PASSWORD: PASSWORD, TABLE_NUMBERS }).tableNumbers;

  it("is empty when unset, and else maps a table id to the number shown", () => {
    expect(load()).toEqual(new Map());
    expect(load("")).toEqual(new Map());
    expect(load("11:1, 17:8")).toEqual(NUMBERS);
  });

  it.each([
    ["something that is no number", "17:x", /tableId:number/],
    ["a number under 1", "17:0", /tableId:number/],
    ["a table listed twice", "11:1,11:2", /table 11 is listed twice/],
    ["a number given twice", "11:1,17:1", /number 1 is given twice/],
    ["the id of another table in service", "11:17,17:8", /number 17 is the id of another table in service/],
  ])("refuses %s", (_what, value, message) => {
    expect(() => load(value)).toThrow(/^Invalid config key TABLE_NUMBERS/);
    expect(() => load(value)).toThrow(message);
  });

  it("reaches the admin service of the Compose stack", () => {
    const compose = readFileSync(fileURLToPath(new URL("../../../infra/docker-compose.yml", import.meta.url)), "utf8").replaceAll("\r\n", "\n");
    expect(/\n {2}admin:\n([\s\S]*?)\n\n/.exec(compose)?.[1]).toContain("TABLE_NUMBERS: ${TABLE_NUMBERS:-}");
  });
});

describe("a table's name", () => {
  it("is the number people know, with the id where they differ", () => {
    expect([17, 9, 8].map((id) => tableLabel(NUMBERS, id))).toEqual(["Table 8 (id 17)", "Table 9", "Table 8 (id 8, replaced)"]);
    expect(tableLabel(new Map([[9, 9]]), 9)).toBe("Table 9");
    expect(tableLabel(new Map(), 17)).toBe("Table 17");
  });
});

describe("the pages", () => {
  const seat = { seat: 0, username: "Alice", stack: "1000000000000000", bot: false };
  const live = (id: number, number: number, state = "running"): LiveTable => ({
    id, name: `Table ${number}`, smallBlind: "5000000000000", bigBlind: "10000000000000", maxSeats: 6, status: state, handInPlay: false, pot: null,
    seats: id === 17 ? [seat] : [], stats: { handsSettled: 0, handsPerHour: null },
  });
  const status: ServerStatus = {
    ready: { database: true, tables: [{ table: 17, state: "halted" }, { table: 9, state: "stopping" }], relayerAddress: null, relayerBalanceWei: null, relayerLow: false },
    claimWei: null,
    tables: [live(11, 1), live(17, 8), live(9, 9)],
  };

  let db: Db;
  beforeAll(async () => {
    db = await freshDb();
    await db.query("insert into players (address, username, username_key, country) values ($1, 'Alice', 'alice', 'US')", [addr(1)]);
    for (const [id, table] of [["h1", 17], ["h2", 8], ["h3", 9]] as const) {
      await db.query("insert into hands values ($1, $2, $3, 1000, 'chain')", [id, `${LEDGER}:${table}`, new Date(NOW - 60_000)]);
      await db.query("insert into player_hand_facts values ($1, $2, $3, false, false, false, false, false, false, 0, 0, false, false, false, false, 0, 0)", [id, addr(1), new Date(NOW - 60_000)]);
    }
    const events = eventsRepo(db);
    // Planned before table 8 was replaced, and over by now.
    await events.plan({ table: 8, kind: "open", name: "Old night", startsAtMs: NOW - 3_600_000, createdBy: "admin" }, NOW - 7_200_000);
    await events.plan({ table: 17, kind: "open", name: "New night", startsAtMs: NOW + 3_600_000 * 3, createdBy: "admin" }, NOW);
  });
  afterAll(() => db.close());

  const build = (tableNumbers?: ReadonlyMap<number, number>) =>
    buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => status, actions: { log: new AdminActions(db), webOrigin: ORIGIN }, modules: MODULES, now: () => NOW, tableNumbers });
  const get = async (url: string, numbers: ReadonlyMap<number, number> | undefined = NUMBERS): Promise<string> => (await build(numbers).inject({ url, headers: { authorization } })).body;

  it("says them on the Games page, and keeps the id as the form's value", async () => {
    const body = await get("/admin/events");
    expect(body).toContain('<option value="11">Table 1 (id 11)</option>');
    expect(body).toContain('<option value="17" disabled>Table 8 (id 17), taken: New night</option>');
    expect(await get("/admin/events?kind=tournament")).toContain('<option value="9">Table 9</option>');
    expect(body).toContain("<p>Table 8 (id 17), opening.");
    expect(body).toContain("<p>Table 8 (id 8, replaced), opening, <");
  });

  it("says them on the overview, its alerts and the next game", async () => {
    const body = await get("/admin");
    expect(body).toContain("<th>Table 8 (id 17)</th>");
    expect(body).toContain("<th>Table 9</th>");
    expect(body).toContain("Table 8 (id 17) is halted.");
    expect(body).toContain("Table 9 is stopping.");
    expect(body).toContain("<strong>New night</strong>, table 8 (id 17), ");
  });

  it("says them on the player list, the profile and the ecosystem page", async () => {
    expect(await get("/admin/players")).toContain("seated at table 8 (id 17)");
    const profile = await get(`/admin/players/${addr(1)}`);
    expect(profile).toContain("Table 8 (id 17), seat 0");
    for (const text of ["<td>Table 8 (id 17)</td>", "<td>Table 8 (id 8, replaced)</td>", "<td>Table 9</td>"]) expect(profile).toContain(text);
    const ecosystem = await get("/admin/ecosystem");
    for (const text of ["<th>Table 8 (id 17)</th>", "<th>Table 8 (id 8, replaced)</th>", "<th>Table 9</th>"]) expect(ecosystem).toContain(text);
  });

  it("writes them into the log", async () => {
    const res = await build(NUMBERS).inject({
      method: "POST",
      url: "/admin/events/plan",
      headers: { authorization, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({ id: randomUUID(), kind: "open", table: "11", name: "Logged", date: "2026-12-28", time: "10:00", utc: "" }).toString(),
    });
    expect(res.headers.location).toBe("/admin/events?done=game-plan");
    expect(await get("/admin/actions")).toContain("table 1 (id 11), opening");
  });

  it("looks as before without the setting", async () => {
    const none = new Map<number, number>();
    const pages = (await Promise.all(["/admin", "/admin/events", "/admin/players", `/admin/players/${addr(1)}`, "/admin/ecosystem"].map((url) => get(url, none)))).join("");
    expect(pages).not.toMatch(/\(id \d+/);
    expect(pages).toContain("seated at table 17");
    expect(pages).toContain(`<td>${LEDGER}:17</td>`);
  });
});
