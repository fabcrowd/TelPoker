// The player list of the admin dashboard: what each filter and order shows, its pages and its CSV download.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminApp, type AdminAppDeps } from "../../src/admin/app";
import { playersPage, playersPageWith } from "../../src/admin/players/list";
import type { LiveTable, ServerStatus } from "../../src/admin/serverStatus";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const BOT = addr(0xb07);
const CHIP = 100_000_000_000n;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const seat = (n: number, username: string, bot: boolean) => ({ seat: n, username, stack: "20000000000000000", bot });
const table: LiveTable = {
  id: 7, name: "Table 7", smallBlind: "500000000000000", bigBlind: "1000000000000000", maxSeats: 6, status: "running", handInPlay: false, pot: null,
  seats: [seat(0, "Alice", false), seat(1, "Robo", true)],
  stats: { handsSettled: 0, handsPerHour: null },
};
const healthy: ServerStatus = { ready: null, tables: [table], claimWei: null };
const down: ServerStatus = { ready: null, tables: null, claimWei: null };

// Fixed at load, so that two players of one hand have exactly the same time and the tie-break is what orders them.
const NOW = Date.now();
const ago = (ms: number): Date => new Date(NOW - ms);

async function player(db: Db, address: string, name: string, age: number, excluded: string | null = null): Promise<void> {
  await db.query("insert into players (address, username, username_key, country, created_at, excluded_reason) values ($1, $2, lower($2), 'US', $3, $4)", [address, name, ago(age), excluded]);
}

async function hand(db: Db, id: string, source: string, age: number, nets: [string, bigint][]): Promise<void> {
  await db.query("insert into hands values ($1, '1', $2, 1000, $3)", [id, ago(age), source]);
  for (const [address, chips] of nets) {
    await db.query("insert into player_hand_facts values ($1, $2, $3, false, false, false, false, false, false, 0, 0, false, false, false, false, $4::numeric, 0)", [id, address, ago(age), String(chips * CHIP)]);
  }
}

async function claim(db: Db, address: string, nonce: number, age: number, end: "confirmed" | "failed" | "open"): Promise<void> {
  await db.query(
    `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at, failed_at)
     values ($1, 1000, $2, $3, '0x', now(), 'secret-client-ip', $4, $5, $6)`,
    [address, nonce, `0xtx${nonce}`, ago(age), end === "confirmed" ? ago(age) : null, end === "failed" ? ago(age) : null],
  );
}

async function seed(db: Db): Promise<void> {
  await player(db, addr(1), "Alice", HOUR);
  await player(db, addr(2), "Bob", 40 * DAY);
  await player(db, addr(3), "Carol", 10 * DAY);
  await player(db, addr(4), "Dave", 20 * DAY, "self_excluded");
  await player(db, addr(5), "Eve", 2 * DAY);
  await player(db, BOT, "Robo", 2 * HOUR);
  await hand(db, "h1", "chain", MINUTE, [[addr(1), 1n], [BOT, -1n]]);
  await hand(db, "h2", "chain", 3 * DAY, [[addr(1), 2n], [addr(2), -2n]]);
  await hand(db, "h3", "chain", 30 * DAY, [[addr(4), 5n]]);
  await hand(db, "s1", "seed", MINUTE, [[addr(3), 9999n], [addr(2), -9999n]]);
  await claim(db, addr(1), 1, HOUR, "confirmed");
  await claim(db, addr(2), 2, 20 * MINUTE, "open");
  await claim(db, addr(3), 3, HOUR, "failed");
  await claim(db, addr(5), 4, 5 * MINUTE, "open");
  await db.query("insert into chat_mutes values ($1, $2, 'mod'), ($3, $4, 'mod')", [addr(2), ago(MINUTE), addr(4), ago(-DAY)]);
  await db.query("insert into sessions values ('live-token-hash', $1, now(), now() + interval '1 hour')", [addr(1)]);
}

let db: Db;
beforeAll(async () => {
  db = await freshDb();
  await seed(db);
});
afterAll(() => db.close());

const app = (deps: Partial<AdminAppDeps> = {}) =>
  buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set([BOT]), serverStatus: async () => healthy, modules: [playersPage], ...deps });
const get = (url: string, deps?: Partial<AdminAppDeps>) => app(deps).inject({ url, headers: { authorization } });

const NAMES: Record<string, string> = { [addr(1)]: "Alice", [addr(2)]: "Bob", [addr(3)]: "Carol", [addr(4)]: "Dave", [addr(5)]: "Eve", [BOT]: "Robo" };
const linked = (body: string): string[] => [...body.matchAll(/href="\/admin\/players\/(0x[0-9a-f]{40})"/g)].map((m) => m[1] as string);
const listed = async (query: string): Promise<(string | undefined)[]> => {
  const res = await get(`/admin/players${query}`);
  expect(res.statusCode).toBe(200);
  return linked(res.body).map((a) => NAMES[a]);
};

describe("filters", () => {
  it.each([
    ["all", ["Alice", "Robo", "Eve", "Carol", "Dave", "Bob"]],
    ["seated", ["Alice", "Robo"]],
    ["played24h", ["Alice", "Robo"]],
    ["played7d", ["Alice", "Robo", "Bob"]],
    ["new7d", ["Alice", "Robo", "Eve"]],
    ["never", ["Eve", "Carol"]],
    ["claim-stuck", ["Bob"]],
    ["claim-failed", ["Carol"]],
    ["excluded", ["Dave"]],
    ["muted", ["Dave"]],
    ["bots", ["Robo"]],
  ])("%s", async (filter, names) => {
    expect(await listed(`?filter=${filter}`)).toEqual(names);
  });

  it("counts the house bots apart from the players", async () => {
    expect((await get("/admin/players")).body).toContain("5 players and 1 house bot");
    expect((await get("/admin/players?filter=excluded")).body).toContain("1 player matches");
    expect((await get("/admin/players?filter=played7d")).body).toContain("2 players and 1 house bot");
    expect((await get("/admin/players?filter=seated")).body).toContain("<p>1 player and 1 house bot</p>");
    expect((await get("/admin/players?filter=bots")).body).toContain("<p>1 house bot</p>");
    expect((await get("/admin/players", { houseBots: new Set() })).body).toContain("<p>6 players</p>");
  });

  it("searches part of a name or the start of a wallet, and takes a wildcard literally", async () => {
    expect(await listed("?q=LIC")).toEqual(["Alice"]);
    expect(await listed(`?q=${BOT.toUpperCase()}`)).toEqual(["Robo"]);
    for (const q of ["%25", "_", "'%20or%201=1%20--"]) expect(await listed(`?q=${q}`)).toEqual([]);
  });
});

describe("sorting", () => {
  it.each([
    ["newest", ["Alice", "Robo", "Eve", "Carol", "Dave", "Bob"]],
    ["last-hand", ["Alice", "Robo", "Bob", "Dave", "Carol", "Eve"]],
    ["hands", ["Alice", "Bob", "Dave", "Robo", "Carol", "Eve"]],
    ["net", ["Dave", "Alice", "Carol", "Eve", "Robo", "Bob"]],
    ["name", ["Alice", "Bob", "Carol", "Dave", "Eve", "Robo"]],
  ])("%s", async (sort, names) => {
    expect(await listed(`?sort=${sort}`)).toEqual(names);
  });
});

describe("page", () => {
  it("shows the marks, amounts and a form, and nothing secret", async () => {
    const { body, headers } = await get("/admin/players");
    for (const text of ["house bot", "excluded: self_excluded", "muted", "seated at table 7", `class="filters"`, `<td class="num">3</td>`, `aria-current="page">Players`]) expect(body).toContain(text);
    for (const secret of ["token-hash", "secret-client-ip", "style=", "data-live"]) expect(body).not.toContain(secret);
    expect(headers["content-type"]).toContain("text/html");
  });

  it("asks for the balances of the listed players only, and shows a dash without them", async () => {
    const asked: string[][] = [];
    const balances = async (addresses: readonly string[]) => {
      asked.push([...addresses]);
      return new Map([[addr(1), { wallet: 7n * CHIP, lobby: 8n * CHIP }]]);
    };
    const { body } = await get("/admin/players?q=alice", { balances });
    expect(asked).toEqual([[addr(1)]]);
    expect(body).toContain(`<td class="num">7</td><td class="num">8</td>`);
    const failed = await get("/admin/players?q=alice", { balances: () => Promise.reject(new Error("rpc down")) });
    expect(failed.statusCode).toBe(200);
    expect(failed.body).toContain(`<td class="num">–</td><td class="num">–</td>`);
  });

  it("opens when the game server cannot be read, and lists nobody as seated", async () => {
    const deps = { serverStatus: async () => down };
    const all = await get("/admin/players", deps);
    expect(all.statusCode).toBe(200);
    expect(linked(all.body)).toHaveLength(6);
    expect(all.body).toContain("could not be read");
    const seated = await get("/admin/players?filter=seated", deps);
    expect(seated.statusCode).toBe(200);
    expect(linked(seated.body)).toEqual([]);
    expect(seated.body).toContain("could not be read");
    // An empty file would read as "nobody sits".
    const csv = await get("/admin/players.csv?filter=seated", deps);
    expect(csv.statusCode).toBe(503);
    expect(csv.body).toContain("could not be read");
  });

  it("reaches every player once, page by page, and keeps the query", async () => {
    const many = await freshDb();
    // One joining time for all: only the address can order them.
    await many.exec(`insert into players (address, username, username_key, country, created_at)
      select '0x' || lpad(to_hex(n), 40, '0'), 'User_' || n, 'user_' || n, 'US', timestamptz '2026-01-01' from generate_series(1, 120) n`);
    const seen: string[] = [];
    for (const page of [1, 2, 3]) {
      const { body } = await get(`/admin/players?q=user&filter=new7d&sort=newest&page=${page}`, { db: many });
      expect(linked(body)).toEqual([]);
      const all = await get(`/admin/players?q=user&filter=never&sort=hands&page=${page}`, { db: many });
      seen.push(...linked(all.body));
      expect(all.body).toContain("120 players match");
      expect(all.body.includes(`q=user&amp;filter=never&amp;sort=hands&amp;page=${page + 1}"`)).toBe(page < 3);
      expect(all.body.includes(`q=user&amp;filter=never&amp;sort=hands&amp;page=${page - 1}"`)).toBe(page > 1);
      expect(all.body).toContain(`href="/admin/players.csv?q=user&amp;filter=never&amp;sort=hands"`);
    }
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen).toEqual([...seen].sort());
    await many.close();
  });

  it("refuses an invalid query", async () => {
    for (const path of ["/admin/players", "/admin/players.csv"]) {
      for (const query of ["filter=nobody", "sort=age", "page=0", "page=x", `q=${"a".repeat(65)}`]) {
        expect([path, query, (await get(`${path}?${query}`)).statusCode]).toEqual([path, query, 400]);
      }
    }
  });

  it("keeps the search out of the log", async () => {
    const lines: string[] = [];
    const logger = { stream: { write: (line: string) => void lines.push(line) } };
    const broken: Db = { ...db, query: () => Promise.reject(new Error("down")) };
    for (const path of ["/admin/players", "/admin/players.csv"]) {
      expect((await get(`${path}?q=private-name`, { logger })).statusCode).toBe(200);
      expect((await get(`${path}?q=private-name`, { logger, db: broken })).statusCode).toBe(500);
    }
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join("")).not.toContain("private-name");
  });
});

describe("CSV", () => {
  const HEAD = "username,address,country,joined,hands,net result (wei),last hand,excluded reason,muted,house bot";

  it("has the rows of the page, in its order", async () => {
    const res = await get("/admin/players.csv?sort=net", { now: () => Date.UTC(2026, 11, 24, 12) });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="players-2026-12-24.csv"');
    const [head, ...rows] = res.body.trimEnd().split("\r\n");
    expect(head).toBe(HEAD);
    expect(rows.map((r) => NAMES[r.split(",")[1] as string])).toEqual(await listed("?sort=net"));
    expect(rows[0]).toBe(`Dave,${addr(4)},US,${ago(20 * DAY).toISOString()},1,${5n * CHIP},${ago(30 * DAY).toISOString()},self_excluded,yes,`);
    expect(rows[2]).toBe(`Carol,${addr(3)},US,${ago(10 * DAY).toISOString()},0,0,,,,`);
    expect(rows[5]).toContain(`,${-2n * CHIP},`);
    expect(rows[4]?.endsWith(",yes")).toBe(true);
    expect((await get("/admin/players.csv?filter=claim-failed&q=car")).body.trimEnd().split("\r\n")).toHaveLength(2);
  });

  it("refuses a download that would be cut short", async () => {
    const whole = await get("/admin/players.csv", { modules: [playersPageWith(6)] });
    expect(whole.statusCode).toBe(200);
    expect(whole.body.trimEnd().split("\r\n")).toHaveLength(7);
    const cut = await get("/admin/players.csv", { modules: [playersPageWith(5)] });
    expect(cut.statusCode).toBe(422);
    expect(cut.headers["content-type"]).toContain("text/plain");
    expect(cut.body).toBe("More than 5 players match. Narrow the search or the filter, then download again.");
  });

  it("quotes cells and keeps a spreadsheet from running them", async () => {
    const odd = await freshDb();
    const names = ["=1+1", "+1", "-1", "@x", "a,b", 'say "hi"', "two\nlines"];
    for (const [i, name] of names.entries()) await player(odd, addr(i + 1), name, (i + 1) * HOUR);
    const { body } = await get("/admin/players.csv", { db: odd });
    for (const [i, cell] of ["'=1+1", "'+1", "'-1", "'@x", '"a,b"', '"say ""hi"""', '"two\nlines"'].entries()) expect(body).toContain(`\r\n${cell},${addr(i + 1)},`);
    await odd.close();
  });

  it("is refused without the password", async () => {
    const res = await app().inject("/admin/players.csv");
    expect([res.statusCode, res.body]).toEqual([401, "Password required."]);
  });
});
