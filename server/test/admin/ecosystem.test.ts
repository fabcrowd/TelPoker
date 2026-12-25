// The ecosystem page and its charts, on a small room whose figures are worked out by hand.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import { bars, columns, ticks } from "../../src/admin/charts";
import type { AdminContext } from "../../src/admin/context";
import { ecosystemPage } from "../../src/admin/ecosystem";
import { Gifts } from "../../src/admin/gifts";
import { render } from "../../src/admin/html";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
/** A Wednesday. */
const NOW = Date.parse("2026-12-23T12:00:00Z");
const A = addr(1);
const B = addr(2);
const C = addr(3);
const D = addr(4);
const BOT = addr(0xb07);

async function player(db: Db, address: string, name: string, country: string, at: string): Promise<void> {
  await db.query("insert into players (address, username, username_key, country, created_at) values ($1, $2, lower($2), $3, $4)", [address, name, country, at]);
}

async function hand(db: Db, id: string, table: string, at: string, dealt: string[], source = "chain"): Promise<void> {
  await db.query("insert into hands values ($1, $2, $3, 1000, $4)", [id, table, at, source]);
  for (const address of dealt) {
    await db.query("insert into player_hand_facts values ($1, $2, $3, false, false, false, false, false, false, 0, 0, false, false, false, false, 0, 0)", [id, address, at]);
  }
}

async function seed(db: Db): Promise<void> {
  await player(db, A, "Alice", "US", "2026-12-01T10:00:00Z");
  await player(db, B, "Bob", "US", "2026-12-06T23:30:00Z"); // a Sunday: still the week of 11-30
  await player(db, C, "Cara", "GB", "2026-12-07T00:00:00Z"); // the Monday after
  await player(db, D, "Dan", "DE", "2026-12-23T09:00:00Z");
  await player(db, BOT, "Robo", "US", "2026-12-01T10:00:00Z");
  await hand(db, "h0", "x:1", "2026-09-01T12:00:00Z", [A]); // before the 90 days
  await hand(db, "h1", "x:1", "2026-12-02T12:00:00Z", [A, BOT]);
  await hand(db, "h2", "x:1", "2026-12-08T12:00:00Z", [A]);
  await hand(db, "h3", "x:2", "2026-12-09T12:00:00Z", [B]);
  await hand(db, "h4", "x:1", "2026-12-23T10:00:00Z", [A, D]);
  await hand(db, "h5", "x:2", "2026-12-23T11:00:00Z", [D]);
  await hand(db, "h6", "x:1", "2026-12-20T12:00:00Z", [BOT]);
  await hand(db, "s1", "x:9", "2026-12-23T08:00:00Z", [C, A], "seed");

  await db.query(
    `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at) values
     ($1, 5000000000000000, 1, '0xok', '0x', now(), 'k', now(), now()),
     ($2, 5000000000000000, 2, '0xsent', '0x', now(), 'k', now(), null)`,
    [A, B],
  );
  await db.query("insert into faucet_claims_settled values ($1, 1000000000000000, 0, '0xearlier', 'k', now(), now())", [A]);
}

/** Makes the table the way the dashboard does, then fills it. */
async function seedGifts(db: Db): Promise<void> {
  await new Gifts({ db, wallet: {} as never, busyAccounts: async () => [], log: () => {} }).list(null);
  const gift = (n: number, amount: string, state: string): Promise<unknown> =>
    db.query(
      `insert into admin_gifts (id, address, amount_wei, state, nonce, tx_hash, raw_tx, broadcast_at)
       values ($1, $2, $3::numeric, $4, $5, $6, '0x', now())`,
      [`00000000-0000-4000-8000-00000000000${n}`, A, amount, state, n, `0x${n}`],
    );
  await gift(1, "200000000000000", "confirmed");
  await gift(2, "100000000000000", "confirmed");
  await gift(3, "900000000000000", "sent");
}

async function open(db: Db, extra: { systemChips?: AdminContext["systemChips"] } = {}): Promise<{ status: number; body: string }> {
  const app = buildAdminApp({
    db,
    password: PASSWORD,
    serverUrl: "http://127.0.0.1:1",
    houseBots: new Set([BOT]),
    modules: [ecosystemPage],
    now: () => NOW,
    serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
    ...extra,
  });
  const res = await app.inject({ url: "/admin/ecosystem", headers: { authorization } });
  await app.close();
  return { status: res.statusCode, body: res.body };
}

const tileValue = (body: string, label: string): string | undefined => new RegExp(`<dt>${label}</dt><dd class="value">([^<]*)</dd>`).exec(body)?.[1];

const cellsOf = (row: string): string[] => [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/gs)].map((m) => (m[1] ?? "").trim());

/** The table view of the chart whose caption starts with `caption`, as [first cell, last cell] per row. */
function numbers(body: string, caption: string): string[][] {
  const figure = body.split('<figure class="chart">').find((f) => f.includes(`<figcaption>${caption}`));
  if (figure === undefined) throw new Error(`no chart "${caption}"`);
  const tbody = /<tbody>(.*?)<\/tbody>/s.exec(figure)?.[1] ?? "";
  return [...tbody.matchAll(/<tr>(.*?)<\/tr>/gs)].map((m) => cellsOf(m[1] ?? ""));
}

const nonZero = (rows: string[][]): string[][] => rows.filter((r) => r[1] !== "0");

function retention(body: string): Map<string, string[]> {
  const tbody = /<tbody>(.*?)<\/tbody>/s.exec(body.slice(body.indexOf("<h2>Retention</h2>")))?.[1] ?? "";
  return new Map([...tbody.matchAll(/<tr>(.*?)<\/tr>/gs)].map((m) => {
    const [week = "", ...rest] = cellsOf(m[1] ?? "");
    return [week, rest];
  }));
}

describe("the ecosystem page", () => {
  let db: Db;
  let body: string;
  beforeAll(async () => {
    db = await freshDb();
    await seed(db);
    await seedGifts(db);
    const res = await open(db, { systemChips: async () => ({ vault: 3_000_000_000_000_000n, ledger: 1_000_000_000_000_000n }) });
    expect(res.status).toBe(200);
    body = res.body;
  });
  afterAll(() => db.close());

  it("is in the shell, without script or inline style", () => {
    expect(body).toContain('<a href="/admin/ecosystem" aria-current="page">Ecosystem</a>');
    expect(body.replace('<script src="/admin/app.js" defer></script>', "")).not.toMatch(/<script|style=|viewBox|data-live/);
  });

  it("shows every tile", () => {
    const tiles = {
      "Played today": "2", // Alice and Dan
      "Played, last 7 days": "2",
      "Played, last 30 days": "3", // and Bob
      "Registered people": "4",
      "Hands in all": "7",
      "Chips in lobby balances": "30,000",
      "Chips at the tables": "10,000",
      "Test TEL claimed": "60,000", // confirmed: the current row and the one set aside
      "Test TEL given as gifts": "3,000",
    };
    for (const [label, value] of Object.entries(tiles)) expect([label, tileValue(body, label)]).toEqual([label, value]);
  });

  it("draws the three charts by day, with 90 days in each table", () => {
    const played = numbers(body, "People who played, per day");
    expect(played).toHaveLength(90);
    expect(played[0]?.[0]).toBe("2026-09-25");
    expect(played[89]?.[0]).toBe("2026-12-23");
    expect(nonZero(played)).toEqual([["2026-12-02", "1"], ["2026-12-08", "1"], ["2026-12-09", "1"], ["2026-12-23", "2"]]);
    expect(nonZero(numbers(body, "Hands per day"))).toEqual([["2026-12-02", "1"], ["2026-12-08", "1"], ["2026-12-09", "1"], ["2026-12-20", "1"], ["2026-12-23", "2"]]);
    expect(nonZero(numbers(body, "New players per day"))).toEqual([["2026-12-01", "1"], ["2026-12-06", "1"], ["2026-12-07", "1"], ["2026-12-23", "1"]]);
  });

  it("counts hands by table, most first, and people by country", () => {
    expect(numbers(body, "Hands per table, last 30 days")).toEqual([["Table 1", "4"], ["Table 2", "2"]]);
    expect(numbers(body, "Players by country")).toEqual([["US", "2"], ["DE", "1"], ["GB", "1"]]);
  });

  it("shows the steps with their share of the registered people", () => {
    expect(numbers(body, "Steps")).toEqual([
      ["Registered", "100%", "4"],
      ["Claimed test TEL", "25%", "1"],
      ["Played a hand", "75%", "3"],
      ["Played on two days", "25%", "1"],
    ]);
    expect(body).toContain("Played a hand · 75%");
  });

  it("shows retention for the last 8 sign-up weeks, future weeks empty", () => {
    const weeks = retention(body);
    expect([...weeks.keys()]).toEqual(["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(weeks.get("2026-11-30")).toEqual(["2", "50%", "100%", "0%", "50%", "", "", "", ""]);
    expect(weeks.get("2026-12-07")).toEqual(["1", "0%", "0%", "0%", "", "", "", "", ""]);
    expect(weeks.get("2026-12-21")).toEqual(["1", "100%", "", "", "", "", "", "", ""]);
    expect(weeks.get("2026-12-14")).toEqual(["0", "–", "–", "", "", "", "", "", ""]);
    expect(body).toContain('<td class="heat h2">50%</td><td class="heat h4">100%</td><td class="heat">0%</td>');
  });

  it("changes nothing for a house bot or a sample hand", async () => {
    const other = await freshDb();
    await seed(other);
    await other.query("delete from player_hand_facts where address = $1 or hand_id = 's1'", [BOT]);
    await other.query("delete from hands where hand_id = 's1'");
    await other.query("delete from players where address = $1", [BOT]);
    await seedGifts(other);
    const res = await open(other, { systemChips: async () => ({ vault: 3_000_000_000_000_000n, ledger: 1_000_000_000_000_000n }) });
    await other.close();
    expect(res.body).toBe(body);
  });

  it("says when the contracts' holdings are not shown or could not be read", async () => {
    const missing = await open(db);
    expect([missing.status, tileValue(missing.body, "Chips in lobby balances")]).toEqual([200, "–"]);
    expect(missing.body).toContain("not shown");
    for (const systemChips of [async () => null, async () => Promise.reject(new Error("rpc"))]) {
      const failed = await open(db, { systemChips });
      expect([failed.status, tileValue(failed.body, "Chips at the tables")]).toEqual([200, "–"]);
      expect(failed.body).toContain("could not be read");
    }
  });
});

describe("the ecosystem page of other rooms", () => {
  it("opens on an empty database, without the gift table", async () => {
    const db = await freshDb();
    const res = await open(db);
    await db.close();
    expect(res.status).toBe(200);
    expect(tileValue(res.body, "Registered people")).toBe("0");
    expect(tileValue(res.body, "Test TEL claimed")).toBe("0");
    expect(tileValue(res.body, "Test TEL given as gifts")).toBe("0");
    expect(res.body.match(/No data yet/g)).toHaveLength(6);
    expect(numbers(res.body, "Steps")[1]).toEqual(["Claimed test TEL", "0%", "0"]);
  });

  it("counts 7 and 30 days with today included, to the first and last moment of a UTC day", async () => {
    const db = await freshDb();
    const edges = [
      "2026-12-16T23:59:59.999Z", // the last moment outside the 7 days
      "2026-12-17T00:00:00Z", // the first inside them
      "2026-11-23T23:59:59.999Z", // the last moment outside the 30 days
      "2026-11-24T00:00:00Z", // the first inside them
    ];
    for (const [i, at] of edges.entries()) {
      await player(db, addr(200 + i), `E${i}`, "US", "2026-11-01T00:00:00Z");
      await hand(db, `e${i}`, "x:1", at, [addr(200 + i)]);
    }
    const res = await open(db);
    await db.close();
    expect(tileValue(res.body, "Played today")).toBe("0");
    expect(tileValue(res.body, "Played, last 7 days")).toBe("1");
    expect(tileValue(res.body, "Played, last 30 days")).toBe("3");
    expect(numbers(res.body, "Hands per table, last 30 days")).toEqual([["Table 1", "3"]]);
  });

  it("filters by days on the raw time, so that its index can serve", async () => {
    const db = await freshDb();
    const asked: string[] = [];
    const spy: Db = { ...db, query: (sql: string, params?: unknown[]) => (asked.push(sql), db.query(sql, params)) } as Db;
    await open(spy);
    await db.close();
    expect(asked.length).toBeGreaterThan(5);
    for (const sql of asked) expect(sql).not.toMatch(/at time zone 'UTC'\)::date\s*[<>=]|\bday\s*(>=|<=|>|<|=)\s*\$/);
  });

  it("puts the countries after the tenth into Other", async () => {
    const db = await freshDb();
    const codes = ["AA", "BB", "CC", "DD", "EE", "FF", "GG", "HH", "II", "JJ", "KK", "LL"];
    for (const [i, code] of codes.entries()) await player(db, addr(100 + i), `P${i}`, code, "2026-12-01T00:00:00Z");
    const res = await open(db);
    await db.close();
    const rows = numbers(res.body, "Players by country");
    expect(rows).toHaveLength(11);
    expect(rows[10]).toEqual(["Other", "2"]);
  });
});

const days = (values: number[]): { key: string; value: number }[] =>
  values.map((value, i) => ({ key: new Date(Date.UTC(2026, 8, 25 + i)).toISOString().slice(0, 10), value }));
const ninety = days(Array.from({ length: 90 }, (_, i) => (i % 9) + 1));

describe("charts", () => {
  it("picks at most four clean, whole tick values", () => {
    expect([0, 3, 7, 48, 950].map(ticks)).toEqual([[], [1, 2, 3], [2, 4, 6, 8], [20, 40, 60], [500, 1000]]);
  });

  it("draws columns with no style and no viewBox, one label for the last and a title on every mark", () => {
    const out = render(columns({ label: "Hands", points: ninety }));
    expect(out).not.toMatch(/style=|viewBox|fill=|stroke=/);
    expect(out).toContain('<svg class="chart" role="img" aria-label="Hands" width="100%" height="');
    expect(out.match(/<rect class="bar"[^>]*><title>[^<]+<\/title><\/rect>/g)).toHaveLength(90);
    // Ninety keyboard stops a chart would bury the page: the day charts' numbers are in the table under each.
    expect(out).not.toContain("tabindex");
    expect(out.match(/class="value"/g)).toHaveLength(1);
    expect(out.match(/class="rule"/g)?.length).toBeLessThanOrEqual(4);
    expect(out.match(/class="axis"/g)).toHaveLength(1);
    expect(out).toContain("<title>Dec 23: 9</title>");
    expect(out).toMatch(/text-anchor="start"[^>]*>Sep 25</);
    expect(out).toMatch(/text-anchor="end"[^>]*>Dec 23</);
  });

  it("keeps each column within 24 px at the widest page", () => {
    const out = render(columns({ label: "Few", points: days([1, 2]) }));
    for (const [, width] of out.matchAll(/<rect class="bar"[^>]* width="([\d.]+)%"/g)) expect((Number(width) / 100) * 1280).toBeLessThanOrEqual(24);
  });

  it("draws bars with a name and one number each, escaped", () => {
    const out = render(bars({ label: "Rows", rows: [{ name: "<b>", value: 1200, note: "50%" }, { name: "Two", value: 0 }] }));
    expect(out).not.toMatch(/style=|viewBox|<b>/);
    expect(out).toContain("&lt;b&gt; · 50%");
    expect(out.match(/class="value"/g)).toHaveLength(2);
    expect(out).toContain("<title>&lt;b&gt; · 50%: 1,200</title>");
    expect(out.match(/<rect class="bar"[^>]*tabindex="0">/g)).toHaveLength(1);
  });

  it("says when there is no data", () => {
    for (const out of [columns({ label: "a", points: days([0, 0]) }), columns({ label: "a", points: [] }), bars({ label: "b", rows: [{ name: "x", value: 0 }] }), bars({ label: "b", rows: [] })]) {
      expect(render(out)).toContain("No data yet");
      expect(render(out)).toContain('class="axis"');
      expect(render(out)).not.toContain("<rect");
    }
  });
});
