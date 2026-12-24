import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import { loadAdminEnv } from "../../src/admin/env";
import { alertsOf } from "../../src/admin/page";
import { adminQueries, DAYS_SHOWN } from "../../src/admin/queries";
import { readServerStatus, type LiveTable, type Ready, type ServerStatus } from "../../src/admin/serverStatus";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const basic = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
const authorization = basic("admin", PASSWORD);
const BOT = addr(0xb07);
const RELAYER = addr(0xaaa);

const ready: Ready = {
  database: true,
  tables: [{ table: 1, state: "running" }],
  relayerAddress: RELAYER,
  relayerBalanceWei: "50000000000000000",
  relayerLow: false,
  faucetAddress: addr(0xfa),
  faucetBalanceWei: "25000000000000000000",
};
const CLAIM_WEI = "1000000000000000000";
const table: LiveTable = {
  id: 1, name: "Table 1", smallBlind: "500000000000000", bigBlind: "1000000000000000", maxSeats: 6, status: "running", handInPlay: true, pot: "3000000000000000",
  seats: [{ seat: 0, username: "Alice", stack: "20000000000000000", bot: false }, { seat: 1, username: "Robo", stack: "20000000000000000", bot: true }],
  stats: { handsSettled: 12, handsPerHour: null },
};
const healthy: ServerStatus = { ready, tables: [table], claimWei: CLAIM_WEI };

async function seed(db: Db): Promise<void> {
  const player = (address: string, name: string, age: string): Promise<unknown> =>
    db.query(`insert into players (address, username, username_key, country, created_at) values ($1, $2, lower($2), 'US', now() - $3::interval)`, [address, name, age]);
  await player(addr(1), "Alice", "1 hour");
  await player(addr(2), "Bob", "40 days");
  await player(BOT, "Robo", "2 hours");
  const hand = async (id: string, source: string, age: string, nets: [string, string][]): Promise<void> => {
    await db.query(`insert into hands values ($1, '1', now() - $2::interval, 1000, $3)`, [id, age, source]);
    for (const [address, net] of nets) {
      await db.query(
        `insert into player_hand_facts values ($1, $2, now() - $3::interval, false, false, false, false, false, false, 0, 0, false, false, false, false, $4::numeric, 0)`,
        [id, address, age, net],
      );
    }
  };
  await hand("h1", "chain", "1 minute", [[addr(1), "100000000000"], [BOT, "-100000000000"]]);
  await hand("h2", "chain", "3 days", [[addr(1), "200000000000"], [addr(2), "-200000000000"]]);
  await hand("s1", "seed", "1 minute", [[addr(2), "999000000000000"]]);
  await db.query("insert into sessions values ('live-token-hash', $1, now(), now() + interval '1 hour'), ('old-token-hash', $2, now(), now() - interval '1 hour')", [addr(1), addr(2)]);
  await db.query(
    `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at, failed_at) values
     ($1, 5000000000000000, 1, '0xok', '0x', now(), 'secret-client-ip', now(), now(), null),
     ($2, 5000000000000000, 2, '0xsent', '0x', now(), 'secret-client-ip', now() - interval '20 minutes', null, null),
     ($3, 5000000000000000, null, null, null, null, 'secret-client-ip', now(), null, null)`,
    [addr(1), addr(2), addr(3)],
  );
}

let db: Db;
beforeAll(async () => {
  db = await freshDb();
  await seed(db);
});
afterAll(() => db.close());

describe("queries", () => {
  it("counts people without the bots, and never the sample hands", async () => {
    expect(await adminQueries(db, new Set([BOT])).totals()).toEqual({
      players: 2, newPlayers7d: 1, hands: 2, hands24h: 1, active24h: 1, signedIn: 1, claims: 3, claimsStuck: 1, claimsFailed: 0,
    });
  });

  it("lists players newest first with their totals and claim", async () => {
    const rows = await adminQueries(db, new Set()).players("");
    expect(rows.map((r) => [r.username, r.hands, r.net_wei, r.claim])).toEqual([
      ["Alice", 2, "300000000000", "confirmed"],
      ["Robo", 1, "-100000000000", null],
      ["Bob", 1, "-200000000000", "sent"],
    ]);
  });

  it("searches by part of a name or the start of a wallet, with no wildcards", async () => {
    const { players } = adminQueries(db, new Set());
    const names = async (q: string): Promise<string[]> => (await players(q)).map((r) => r.username);
    expect(await names("LIC")).toEqual(["Alice"]);
    expect(await names(BOT.toUpperCase())).toEqual(["Robo"]);
    expect(await names("%")).toEqual([]);
    expect(await names("' or 1=1 --")).toEqual([]);
  });

  it("gives every day, with zeros", async () => {
    const days = await adminQueries(db, new Set([BOT])).days();
    expect(days).toHaveLength(DAYS_SHOWN);
    const sum = (key: "signups" | "hands" | "active" | "claims"): number => days.reduce((n, d) => n + d[key], 0);
    expect([sum("signups"), sum("hands"), sum("active"), sum("claims")]).toEqual([1, 2, 3, 3]);
    expect(days.map((d) => d.day)).toEqual([...days.map((d) => d.day)].sort().reverse());
  });

  it("keeps listing and counting the transfers set aside for a top-up", async () => {
    const topped = await freshDb();
    await seed(topped);
    // Alice has a current row too; Robo has only the set-aside one.
    await topped.query(
      `insert into faucet_claims_settled (address, amount_wei, nonce, tx_hash, client_key, created_at, confirmed_at) values
       ($1, 1000, 0, '0xearlier', 'secret-client-ip', now() - interval '1 second', now()),
       ($2, 2000, 3, '0xonly', 'secret-client-ip', now() - interval '2 seconds', now())`,
      [addr(1), BOT],
    );
    const q = adminQueries(topped, new Set([BOT]));
    expect(await q.totals()).toMatchObject({ claims: 5, claimsStuck: 1, claimsFailed: 0 });
    expect((await q.players("")).map((r) => [r.username, r.claim])).toEqual([["Alice", "confirmed"], ["Robo", "confirmed"], ["Bob", "sent"]]);
    const list = await q.claims();
    expect(list).toHaveLength(5);
    expect(list.filter((c) => c.address === addr(1)).map((c) => [c.tx_hash, c.amount_wei, c.state])).toEqual([
      ["0xok", "5000000000000000", "confirmed"],
      ["0xearlier", "1000", "confirmed"],
    ]);
    expect((await q.days()).reduce((n, d) => n + d.claims, 0)).toBe(5);
    await topped.close();
  });

  it("works on an empty database", async () => {
    const empty = await freshDb();
    const q = adminQueries(empty, new Set());
    expect((await q.totals()).players).toBe(0);
    expect([await q.players(""), await q.claims()]).toEqual([[], []]);
    await empty.close();
  });
});

describe("page", () => {
  const app = (status: ServerStatus = healthy, from: Db = db) =>
    buildAdminApp({ db: from, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set([BOT]), serverStatus: async () => status });
  const get = (url: string, status?: ServerStatus, from?: Db) => app(status, from).inject({ url, headers: { authorization } });

  it("shows tables, players and claims, and no session or client address", async () => {
    const { statusCode, body, headers } = await get("/admin");
    expect(statusCode).toBe(200);
    for (const text of ["Alice 200,000 · Robo (bot) 200,000", "0.0500 TEL", "25.0000 TEL", addr(1), "house bot", "0xsent"]) expect(body).toContain(text);
    for (const secret of ["token-hash", "secret-client-ip"]) expect(body).not.toContain(secret);
    expect(headers["content-security-policy"]).toContain("default-src 'none'");
    expect(headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("escapes what it is given", async () => {
    const attack = `"><script>x</script>`;
    const evil = { ...healthy, tables: [{ ...table, name: attack }] };
    const { body } = await get(`/admin?q=${encodeURIComponent(attack)}`, evil);
    expect(body).not.toContain("<script>x");
    expect(body).toContain("&quot;&gt;&lt;script&gt;x");
  });

  it("reaches every registered player, page by page, and keeps the search on the way", async () => {
    const many = await freshDb();
    await many.exec(`insert into players (address, username, username_key, country, created_at)
      select '0x' || lpad(to_hex(n), 40, '0'), 'User_' || n, 'user_' || n, 'US', now() - n * interval '1 minute' from generate_series(1, 120) n`);
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) {
      const { body } = await get(`/admin?q=user&page=${page}`, healthy, many);
      for (const [, name] of body.matchAll(/<th>(User_\d+)<\/th>/g)) seen.add(name as string);
      expect(body).toContain("of 120 registered that match");
      expect(body.includes(`q=user&amp;page=${page + 1}#players`)).toBe(page < 3);
      expect(body.includes(`q=user&amp;page=${page - 1}#players`)).toBe(page > 1);
    }
    expect(seen.size).toBe(120);
    expect((await get("/admin?page=0", healthy, many)).statusCode).toBe(400);
    await many.close();
  });

  it("shows nothing without the password, on any path", async () => {
    const wrong = [undefined, "", "Basic", "Basic !!!", `Bearer ${PASSWORD}`, basic("admin", ""), basic(PASSWORD, ""), basic("admin", `${PASSWORD}x`), basic("admin", PASSWORD.slice(1)), `Basic ${Buffer.from(PASSWORD).toString("base64")}`];
    for (const url of ["/admin", "/admin/", "/admin?q=a", "/admin/style.css", "/admin/app.js", "/nowhere", "/healthz/x"]) {
      for (const value of wrong) {
        const res = await app().inject({ url, headers: value === undefined ? {} : { authorization: value } });
        expect([url, value, res.statusCode, res.body]).toEqual([url, value, 401, "Password required."]);
        expect(res.headers["www-authenticate"]).toMatch(/^Basic /);
      }
    }
  });

  it("asks for the user name too once one is set", async () => {
    const named = buildAdminApp({ db, username: "Owner1", password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => healthy });
    const code = async (name: string, word = PASSWORD) => (await named.inject({ url: "/admin", headers: { authorization: basic(name, word) } })).statusCode;
    expect([await code("Owner1"), await code("owner1"), await code(""), await code("admin"), await code("Owner1", "wrong")]).toEqual([200, 401, 401, 401, 401]);
  });

  it("stops looking after 20 wrong tries, also at the right login, until 10 minutes have passed", async () => {
    let time = 0;
    const guarded = buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => healthy, now: () => time });
    const code = async (word: string | null) => (await guarded.inject({ url: "/admin", headers: word === null ? {} : { authorization: basic("a", word) } })).statusCode;
    for (let i = 0; i < 30; i++) expect(await code(null)).toBe(401); // a browser's first request, which carries no login
    for (let i = 0; i < 30; i++) expect(await code("guess-0")).toBe(401); // a page left open with an old password
    for (let i = 0; i < 20; i++) expect(await code(`guess-${i}`)).toBe(401);
    expect([await code("guess"), await code(PASSWORD)]).toEqual([429, 429]);
    expect((await guarded.inject({ url: "/healthz" })).statusCode).toBe(200);
    time += 10 * 60_000;
    expect(await code(PASSWORD)).toBe(200);
  });

  it("takes any user name when none is set, and a password with a colon in it", async () => {
    const odd = buildAdminApp({ db, password: "with:colons:in:it:123", serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => healthy });
    expect((await odd.inject({ url: "/admin", headers: { authorization: basic("me", "with:colons:in:it:123") } })).statusCode).toBe(200);
  });

  it("answers the health check without a password, and says nothing else there", async () => {
    expect((await app().inject("/healthz")).body).toBe('{"ok":true}');
  });

  it("has no way to write", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"] as const) {
      expect((await app().inject({ method, url: "/admin", headers: { authorization } })).statusCode).toBe(404);
    }
  });

  it("keeps searches out of the log", async () => {
    const lines: string[] = [];
    const logged = buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => healthy, logger: { stream: { write: (line: string) => void lines.push(line) } } });
    await logged.inject({ url: "/admin?q=private-name", headers: { authorization } });
    expect(lines.join("")).not.toContain("private-name");
  });

  it("refuses an overlong search", async () => {
    expect((await get(`/admin?q=${"a".repeat(65)}`)).statusCode).toBe(400);
  });

  it("still opens, and says so, when the server and the database are down", async () => {
    const broken: Db = { ...db, query: () => Promise.reject(new Error("down")) };
    const { statusCode, body } = await get("/admin", { ready: null, tables: null, claimWei: null }, broken);
    expect(statusCode).toBe(200);
    expect(body).toContain("This dashboard cannot read the database.");
    expect(body).toContain("no usable answer on /readyz");
    expect(body).not.toContain("All good");
  });
});

describe("alerts", () => {
  const totals = { claimsStuck: 0, claimsFailed: 0 } as never;
  const data = { totals, found: 0, players: [], claims: [], days: [] };
  const texts = (change: Partial<Ready>): string[] => alertsOf({ at: new Date(), gifts: null, server: { ready: { ...ready, ...change }, tables: [], claimWei: CLAIM_WEI }, data }).map((a) => `${a.level} ${a.text}`);

  it("is silent when all is well", () => expect(texts({})).toEqual([]));
  it("names a halted table before a stopping one", () => {
    const found = texts({ tables: [{ table: 1, state: "stopping" }, { table: 2, state: "halted" }] });
    expect(found[0]).toMatch(/^bad Table 2 is halted/);
    expect(found[1]).toMatch(/^warn Table 1 is stopping/);
  });
  it("accepts a server without tables, and not one whose table list is missing", () => {
    const off = { ...ready, tables: [] };
    expect(alertsOf({ at: new Date(), gifts: null, server: { ready: off, tables: null, claimWei: null }, data })).toEqual([]);
    expect(alertsOf({ at: new Date(), gifts: null, server: { ready, tables: null, claimWei: null }, data })).toHaveLength(1);
  });
  it("warns while the faucet can still pay a few claims, and says how many", () => {
    expect(texts({ faucetBalanceWei: "19999999999999999999" })).toEqual(["warn The faucet can pay only 19 more claims: npm run launch:fund-faucet -- --amount <TEL>."]);
    expect(texts({ faucetBalanceWei: "20000000000000000000" })).toEqual([]);
  });
  it("reports low gas, an empty faucet and a lost database", () => {
    expect(texts({ relayerLow: true, faucetBalanceWei: "0", database: false })).toHaveLength(3);
  });
});

describe("server status", () => {
  const answer = (status: number, body: unknown): typeof fetch => async () => new Response(JSON.stringify(body), { status });

  it("reads the body of a 503 too", async () => {
    expect((await readServerStatus("http://s", answer(503, { ...ready, ok: false }))).ready).toMatchObject({ relayerAddress: RELAYER });
  });
  it("gives null for a strange answer or none", async () => {
    expect(await readServerStatus("http://s", answer(200, { hello: 1 }))).toEqual({ ready: null, tables: null, claimWei: null });
    expect(await readServerStatus("http://s", async () => Promise.reject(new Error("refused")))).toEqual({ ready: null, tables: null, claimWei: null });
  });
});

describe("settings", () => {
  it("listens on loopback unless told otherwise", () => {
    expect(loadAdminEnv({ DATABASE_URL: "postgres://u:p@h/d", ADMIN_PASSWORD: PASSWORD })).toMatchObject({ host: "127.0.0.1", port: 4300 });
  });
  it("never repeats a bad database address", () => {
    expect(() => loadAdminEnv({ DATABASE_URL: "mysql://u:hunter2@h/d" })).toThrow(/^Invalid config key DATABASE_URL$/);
  });
  it("does not start without a long password, and never repeats a short one", () => {
    for (const ADMIN_PASSWORD of [undefined, "", "hunter2"]) {
      expect(() => loadAdminEnv({ DATABASE_URL: "postgres://u:p@h/d", ADMIN_PASSWORD })).toThrow(/^Invalid config key ADMIN_PASSWORD$/);
    }
  });
  it("refuses the value of the public example file", () => {
    const line = /^ADMIN_PASSWORD=(.*?)\r?$/m.exec(readFileSync(fileURLToPath(new URL("../../../infra/.env.example", import.meta.url)), "utf8"));
    expect(line).not.toBeNull();
    expect(() => loadAdminEnv({ DATABASE_URL: "postgres://u:p@h/d", ADMIN_PASSWORD: line?.[1] })).toThrow("ADMIN_PASSWORD");
  });
  it("asks Postgres for read-only transactions", () => {
    expect(new URL(loadAdminEnv({ DATABASE_URL: "postgres://u:p@h:5432/d", ADMIN_PASSWORD: PASSWORD }).databaseUrl).searchParams.get("options")).toBe("-c default_transaction_read_only=on");
  });
});

describe("separation", () => {
  const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");

  it("imports nothing of the dealer, the relayer, the claim, the bots or the server's config", () => {
    const dir = fileURLToPath(new URL("../../src/admin", import.meta.url));
    const imports = readdirSync(dir).flatMap((f) => [...readFileSync(join(dir, f), "utf8").matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)["']([^"']+)["']/g)].map((m) => m[1] as string));
    const allowed = /^(\.\/\w+|\.\.\/db(\/types)?|fastify|zod|viem(\/accounts)?|node:crypto|\.\.\/faucet\/wallet|\.\.\/table\/viemTransport|@telcoinpoker\/shared)$/;
    expect(imports.length).toBeGreaterThan(10);
    expect(imports.filter((i) => !allowed.test(i))).toEqual([]);
  });

  it("publishes no port, holds no key of the game server, and gets only its own path from Caddy", () => {
    const compose = read("../../../infra/docker-compose.yml").replaceAll("\r\n", "\n");
    const service = /\n {2}admin:\n([\s\S]*?)\n\n/.exec(compose)?.[1] ?? "";
    expect(service).not.toMatch(/env_file|ports:/);
    const names = [...(/environment:\n([\s\S]*?)\n {4}healthcheck/.exec(service)?.[1] ?? "").matchAll(/^ {6}(\w+):/gm)].map((m) => m[1]);
    expect(names).toEqual(["NODE_ENV", "ADMIN_HOST", "ADMIN_PORT", "ADMIN_USERNAME", "ADMIN_PASSWORD", "ADMIN_SERVER_URL", "ADMIN_GIFT_KEY", "WEB_ORIGIN", "TELCOIN_NETWORK", "PLAYER_VAULT_ADDRESS", "TABLE_RPC_URL", "DATABASE_URL", "HOUSE_BOTS"]);
    // Twice: once on the API's name and once on the web app's.
    const forwarded = ["@admin path /admin /admin/*", "reverse_proxy @admin admin:4300"];
    expect(read("../../../infra/Caddyfile").match(/.*admin.*/g)?.map((l) => l.trim())).toEqual([...forwarded, ...forwarded]);
  });
});
