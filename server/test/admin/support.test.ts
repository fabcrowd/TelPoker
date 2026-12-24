// The operator's support actions, the chat page and the action log, against a database seeded here.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { AdminActions } from "../../src/admin/actions";
import { buildAdminApp, type AdminAppDeps } from "../../src/admin/app";
import { chatPage } from "../../src/admin/chat";
import type { PageModule } from "../../src/admin/context";
import type { Gifts } from "../../src/admin/gifts";
import { render } from "../../src/admin/html";
import { supportActions, supportSection } from "../../src/admin/players/support";
import type { Db } from "../../src/db/types";
import { chatRepo } from "../../src/repos/chat";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const ORIGIN = "https://site.example";
const login = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const ALICE = addr(1);
const BOB = addr(2);
const NOBODY = addr(99);
const HASH = `0x${"ab".repeat(32)}`;

/** Stands in for the profile page, which another module draws. */
const profile: PageModule = (app, ctx) => {
  app.get("/admin/test-profile/:address", async (req, reply) => {
    const { address } = req.params as { address: string };
    const [row] = await ctx.db.query<{ username: string; excluded_reason: string | null }>("select username, excluded_reason from players where address = $1", [address]);
    const section = await supportSection(ctx, { address, username: row?.username ?? "", excludedReason: row?.excluded_reason ?? null }, req.query as Record<string, string>);
    return reply.type("text/html; charset=utf-8").send(render(section));
  });
};

async function seed(db: Db): Promise<void> {
  for (const [address, name] of [[ALICE, "Alice"], [BOB, "Bob"]]) {
    await db.query("insert into players (address, username, username_key, country) values ($1, $2, lower($2), 'US')", [address, name]);
  }
  await db.query("insert into chat_messages (address, body) values ($1, 'first'), ($2, 'bobs words'), ($1, '<b>second</b>')", [ALICE, BOB]);
  await db.query(
    "insert into sessions values ('token-a1', $1, now(), now() + interval '1 hour'), ('token-a2', $1, now(), now() + interval '1 hour'), ('token-b', $2, now(), now() + interval '1 hour')",
    [ALICE, BOB],
  );
}

const opened: Db[] = [];
afterEach(async () => {
  while (opened.length > 0) await opened.pop()?.close();
});

async function database(): Promise<Db> {
  const db = await freshDb();
  opened.push(db);
  await seed(db);
  return db;
}

async function setUp(extra: Partial<AdminAppDeps> = {}) {
  const db = await database();
  const log = new AdminActions(db);
  const app = buildAdminApp({
    db,
    password: PASSWORD,
    serverUrl: "http://unused",
    houseBots: new Set(),
    serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
    actions: { log, webOrigin: ORIGIN },
    modules: [supportActions, chatPage, profile],
    ...extra,
  });
  const post = (url: string, fields: Record<string, string>, { origin = ORIGIN, authorization = login }: { origin?: string; authorization?: string | null } = {}) =>
    app.inject({
      method: "POST",
      url,
      headers: { "content-type": "application/x-www-form-urlencoded", origin, ...(authorization === null ? {} : { authorization }) },
      payload: new URLSearchParams(fields).toString(),
    });
  const act = (url: string, fields: Record<string, string>) => post(url, { id: randomUUID(), ...fields });
  const get = async (url: string): Promise<string> => {
    const res = await app.inject({ url, headers: { authorization: login } });
    expect(res.statusCode).toBe(200);
    return res.body;
  };
  return { db, log, app, post, act, get };
}

type World = Awaited<ReturnType<typeof setUp>>;

const state = async (db: Db) => ({
  players: await db.query("select address, excluded_reason from players order by address"),
  mutes: await db.query("select address, muted_by, muted_until from chat_mutes order by address"),
  messages: await db.query("select id, removed_at, removed_by from chat_messages order by id"),
  sessions: await db.query("select address, count(*)::int as n from sessions group by address order by address"),
  claims: await db.query("select address, tx_hash from faucet_claims order by address"),
});

type ClaimKind = "failed" | "confirmed" | "unconfirmed";
const claim = (db: Db, address: string, kind: ClaimKind, hash = HASH): Promise<unknown> =>
  db.query(
    `insert into faucet_claims (address, amount_wei, nonce, tx_hash, raw_tx, broadcast_at, client_key, created_at, confirmed_at, failed_at)
     values ($1, 5000000000000000, 1, $2, '0x', now(), 'client-key', now(), case when $3 = 'confirmed' then now() end, case when $3 = 'failed' then now() end)`,
    [address, hash, kind],
  );

const mute = (db: Db, address: string): Promise<unknown> => db.query("insert into chat_mutes values ($1, now() + interval '1 hour', 'mod')", [address]);

interface Case {
  name: string;
  url: string;
  fields: Record<string, string>;
  prepare?: (db: Db) => Promise<unknown>;
  kind: string;
  detail: RegExp;
  location: string;
  effect: (db: Db) => Promise<unknown>;
  expected: unknown;
}

const one = async (db: Db, sql: string): Promise<unknown> => (await db.query<{ v: unknown }>(sql))[0]?.v;
const to = (kind: string): string => `/admin/players/${ALICE}?done=${kind}#support`;

const CASES: Case[] = [
  {
    name: "mute", url: "/admin/players/mute", fields: { address: ALICE }, kind: "chat-mute", detail: /24 hours.*2 messages/, location: to("chat-mute"),
    effect: (db) => one(db, `select count(*)::int as v from chat_messages where address = '${ALICE}' and removed_by = 'password:admin'`), expected: 2,
  },
  {
    name: "unmute", url: "/admin/players/unmute", fields: { address: ALICE }, prepare: (db) => mute(db, ALICE), kind: "chat-unmute", detail: /mute ended/i, location: to("chat-unmute"),
    effect: (db) => one(db, "select count(*)::int as v from chat_mutes where muted_until > now()"), expected: 0,
  },
  {
    name: "remove", url: "/admin/chat/remove", fields: { message: "1" }, kind: "chat-remove", detail: /message 1/, location: "/admin/chat?done=chat-remove",
    effect: (db) => one(db, "select string_agg(id::text, ',') as v from chat_messages where removed_at is not null and removed_by = 'password:admin'"), expected: "1",
  },
  {
    name: "sign out", url: "/admin/players/sign-out", fields: { address: ALICE }, kind: "sign-out", detail: /2 sign-ins/, location: to("sign-out"),
    effect: (db) => one(db, "select string_agg(address, ',') as v from sessions"), expected: BOB,
  },
  {
    name: "exclude", url: "/admin/players/exclude", fields: { address: ALICE, reason: "compliance" }, kind: "exclude", detail: /compliance/, location: to("exclude"),
    effect: (db) => one(db, `select excluded_reason as v from players where address = '${ALICE}'`), expected: "compliance",
  },
  {
    name: "include", url: "/admin/players/include", fields: { address: ALICE, username: "Alice", note: "asked by mail" },
    prepare: (db) => db.query("update players set excluded_reason = 'self_excluded' where address = $1", [ALICE]),
    kind: "exclusion-cleared", detail: /self_excluded.*asked by mail/, location: to("exclusion-cleared"),
    effect: (db) => one(db, `select excluded_reason as v from players where address = '${ALICE}'`), expected: null,
  },
  {
    name: "claim reset", url: "/admin/players/claim-reset", fields: { address: ALICE }, prepare: (db) => claim(db, ALICE, "failed"), kind: "claim-reset",
    detail: new RegExp(`50,000 chips.*${HASH}`), location: to("claim-reset"),
    effect: (db) => one(db, "select count(*)::int as v from faucet_claims"), expected: 0,
  },
];

describe("every support action", () => {
  it.each(CASES)("$name: applies once, logs it, and is guarded", async ({ url, fields, prepare, kind, detail, location, effect, expected }) => {
    const { db, log, post } = await setUp();
    await prepare?.(db);
    const before = await state(db);
    const form = { id: randomUUID(), ...fields };

    expect((await post(url, form, { origin: "https://evil.example" })).statusCode).toBe(403);
    expect((await post(url, form, { authorization: null })).statusCode).toBe(401);
    expect(await state(db)).toEqual(before);

    for (let i = 0; i < 2; i++) {
      const res = await post(url, form);
      expect([res.statusCode, res.headers.location]).toEqual([303, location]);
    }
    expect(await effect(db)).toEqual(expected);
    const rows = await log.list(null, 10);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: form.id, operator: "password:admin", kind, target: ALICE });
    expect(rows[0]?.detail).toMatch(detail);
  });

  it.each(CASES)("$name: does not exist with actions off", async ({ url, fields }) => {
    const { post } = await setUp({ actions: undefined });
    expect((await post(url, { id: randomUUID(), ...fields })).statusCode).toBe(404);
  });
});

/** The request is turned down with this code, and neither the database nor the log changes. */
async function refused({ db, log, act }: World, url: string, fields: Record<string, string>, code: string): Promise<void> {
  const before = await state(db);
  const res = await act(url, fields);
  expect(res.statusCode).toBe(303);
  expect(res.headers.location).toContain(`?refused=${code}`);
  expect(await state(db)).toEqual(before);
  expect(await log.list(null, 10)).toEqual([]);
}

describe("requests that cannot apply", () => {
  it("refuses an unknown address everywhere and a malformed one with 400", async () => {
    const world = await setUp();
    const fields = { reason: "staff", username: "x", note: "x" };
    for (const path of ["mute", "unmute", "sign-out", "exclude", "include", "claim-reset"]) {
      await refused(world, `/admin/players/${path}`, { address: NOBODY, ...fields }, "unknown");
      for (const address of ["0x12", "Alice", `${ALICE}?x=1`, ""]) expect((await world.act(`/admin/players/${path}`, { address, ...fields })).statusCode).toBe(400);
    }
    await refused(world, "/admin/chat/remove", { message: "9999" }, "no-message");
    for (const message of ["", "0", "-1", "1.5", "x", "99999999999"]) expect((await world.act("/admin/chat/remove", { message })).statusCode).toBe(400);
    expect((await world.act("/admin/players/exclude", { address: ALICE, reason: "bored" })).statusCode).toBe(400);
  });

  it("refuses to unmute who is not muted, to remove twice, and to sign out who is not signed in", async () => {
    const world = await setUp();
    await refused(world, "/admin/players/unmute", { address: ALICE }, "not-muted");
    await world.db.query("delete from sessions where address = $1", [ALICE]);
    await refused(world, "/admin/players/sign-out", { address: ALICE }, "no-sessions");
    await world.db.query("update chat_messages set removed_at = now(), removed_by = 'mod' where id = 1");
    await refused(world, "/admin/chat/remove", { message: "1" }, "no-message");
  });

  it("does not overwrite an exclusion", async () => {
    const world = await setUp();
    await world.db.query("update players set excluded_reason = 'self_excluded' where address = $1", [ALICE]);
    await refused(world, "/admin/players/exclude", { address: ALICE, reason: "staff" }, "already-excluded");
  });

  it("clears a self-exclusion or a compliance exclusion only with the username and a note", async () => {
    const world = await setUp();
    await refused(world, "/admin/players/include", { address: ALICE, username: "Alice", note: "x" }, "not-excluded");
    for (const reason of ["self_excluded", "compliance"]) {
      await world.db.query("update players set excluded_reason = $2 where address = $1", [ALICE, reason]);
      for (const [username, note] of [["", "why"], ["Bob", "why"], ["alice", "why"], ["Alice", ""], ["Alice", "   "], ["Alice", "a".repeat(201)]] as const) {
        await refused(world, "/admin/players/include", { address: ALICE, username, note }, "confirm");
      }
    }
  });

  it("clears a staff exclusion with neither", async () => {
    const { db, act, log } = await setUp();
    await db.query("update players set excluded_reason = 'staff' where address = $1", [ALICE]);
    const res = await act("/admin/players/include", { address: ALICE, username: "", note: "" });
    expect(res.headers.location).toBe(to("exclusion-cleared"));
    expect((await log.list(ALICE, 5))[0]?.detail).toBe("was staff");
  });

  it("removes only a failed claim of that player", async () => {
    const world = await setUp();
    await refused(world, "/admin/players/claim-reset", { address: ALICE }, "no-failed-claim");
    for (const kind of ["confirmed", "unconfirmed"] as const) {
      await world.db.query("delete from faucet_claims");
      await claim(world.db, ALICE, kind);
      await claim(world.db, BOB, "failed", "0xbob");
      await refused(world, "/admin/players/claim-reset", { address: ALICE }, "no-failed-claim");
    }
    await world.db.query("delete from faucet_claims where address = $1", [ALICE]);
    await claim(world.db, ALICE, "failed");
    await world.act("/admin/players/claim-reset", { address: ALICE });
    expect(await world.db.query("select address from faucet_claims")).toEqual([{ address: BOB }]);
  });
});

describe("mute", () => {
  it("leaves the tables as the server's own mute does", async () => {
    const theirs = await database();
    const { db: ours, act } = await setUp();
    // An earlier, run-out mute and a message already taken down must be treated alike too.
    for (const db of [theirs, ours]) {
      await db.query("insert into chat_mutes values ($1, now() - interval '1 hour', 'mod')", [ALICE]);
      await db.query("update chat_messages set removed_at = now(), removed_by = 'mod' where id = 1");
    }
    await chatRepo(theirs).muteAuthor(ALICE, "password:admin", 24);
    await act("/admin/players/mute", { address: ALICE });
    const rows = async (db: Db) => [
      await db.query("select address, muted_by, round(extract(epoch from muted_until - now()) / 3600)::int as hours from chat_mutes order by address"),
      await db.query("select id, address, body, removed_by, removed_at is null as shown from chat_messages order by id"),
    ];
    expect(await rows(ours)).toEqual(await rows(theirs));
  });
});

describe("the profile section", () => {
  const section = (world: World, query = "") => world.get(`/admin/test-profile/${ALICE}${query}`);
  const actionsIn = (body: string): string[] => [...body.matchAll(/action="\/admin\/players\/([\w-]+)"/g)].map((m) => m[1] as string);
  const gifting = { gifts: {} as unknown as Gifts, webOrigin: ORIGIN };

  it("shows only the forms that apply, each with a fresh id", async () => {
    const world = await setUp();
    const first = await section(world);
    expect(actionsIn(first)).toEqual(["mute", "sign-out", "exclude"]);
    expect(first).toContain('id="support"');
    expect(first).toContain("2 now");
    expect(first).not.toContain("Give chips");
    expect(first).not.toContain("token-a");
    const ids = [...first.matchAll(/name="id" value="([0-9a-f-]{36})"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(3);

    await mute(world.db, ALICE);
    await claim(world.db, ALICE, "failed");
    await world.db.query("delete from sessions");
    await world.db.query("update players set excluded_reason = 'compliance' where address = $1", [ALICE]);
    const later = await section(world);
    expect(actionsIn(later)).toEqual(["unmute", "include", "claim-reset"]);
    expect(later).toContain("compliance");
    expect(later).toContain('name="username"');
    expect(later).toContain('name="note"');
  });

  it("asks for no username to clear a staff exclusion", async () => {
    const world = await setUp();
    await world.db.query("update players set excluded_reason = 'staff' where address = $1", [ALICE]);
    const body = await section(world);
    expect(actionsIn(body)).toContain("include");
    expect(body).not.toContain('type="text"');
  });

  it("links to the gift page when gifts are on", async () => {
    const world = await setUp({ gifting });
    expect(await section(world)).toContain(`<a href="/admin/gift?to=${ALICE}">Give chips</a>`);
  });

  it("says how the last action ended, and echoes nothing of the query", async () => {
    const world = await setUp();
    expect(await section(world, "?done=chat-mute")).toContain('class="note"');
    expect(await section(world, "?refused=no-failed-claim")).toContain('class="note"');
    for (const query of ["?done=%3Cscript%3Eqqq", "?refused=qqq", "?done=constructor", "?refused=__proto__", "?done=a&done=b"]) {
      const body = await section(world, query);
      expect(body).not.toContain("qqq");
      expect(body).not.toContain('class="note"');
    }
  });

  it("has no form with actions off", async () => {
    const world = await setUp({ actions: undefined });
    const body = await section(world);
    expect(body).toContain("Actions are off until WEB_ORIGIN is set.");
    expect(body).not.toContain("<form");
  });

  it("still opens when the database cannot be read", async () => {
    const world = await setUp();
    const broken: Db = { ...world.db, query: () => Promise.reject(new Error("down")) };
    const body = render(await supportSection({ db: broken, actions: world.log } as never, { address: ALICE, username: "Alice", excludedReason: null }, {}));
    expect(body).toContain("could not be read");
    expect(body).not.toContain("<form");
  });
});

describe("chat page", () => {
  it("lists messages, removed ones and mutes, with forms", async () => {
    const world = await setUp();
    await world.db.query("update chat_messages set removed_at = '2026-01-02T03:04:00Z', removed_by = 'mod' where id = 1");
    await mute(world.db, BOB);
    const body = await world.get("/admin/chat");
    expect(body).toContain('<a href="/admin/chat" aria-current="page">Chat</a>');
    expect(body).toContain(`<a href="/admin/players/${ALICE}">Alice</a>`);
    expect(body).toContain("&lt;b&gt;second&lt;/b&gt;");
    expect(body).toContain("removed 2026-01-02 03:04");
    expect([...body.matchAll(/name="message" value="(\d+)"/g)].map((m) => m[1])).toEqual(["3", "2"]);
    expect(body).toContain('action="/admin/players/unmute"');
    expect(body).toContain("next load");
  });

  it("shows the 100 newest", async () => {
    const world = await setUp();
    await world.db.query("insert into chat_messages (address, body) select $1, 'bulk ' || n from generate_series(1, 120) n", [BOB]);
    const body = await world.get("/admin/chat");
    expect([...body.matchAll(/name="message"/g)]).toHaveLength(100);
    expect(body).toContain("bulk 120<");
    expect(body).not.toContain("bulk 20<");
  });

  it("renders with nothing at all, and with actions off without a form", async () => {
    const world = await setUp({ actions: undefined });
    expect(await world.get("/admin/chat")).not.toContain("<form");
    await world.db.query("delete from chat_messages");
    const body = await world.get("/admin/chat");
    expect(body).toContain("No messages.");
    expect(body).toContain("Nobody is muted.");
  });
});

describe("log page", () => {
  it("shows the actions newest first with the note escaped, 100 a page", async () => {
    const world = await setUp();
    await world.db.query("update players set excluded_reason = 'compliance' where address = $1", [ALICE]);
    await world.act("/admin/players/include", { address: ALICE, username: "Alice", note: "<script>x</script>" });
    const body = await world.get("/admin/actions");
    expect(body).toContain('<a href="/admin/actions" aria-current="page">Log</a>');
    expect(body).toContain("exclusion-cleared");
    expect(body).toContain(`<a href="/admin/players/${ALICE}">Alice</a>`);
    expect(body).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(body).not.toContain("<script>x");

    await world.db.query("insert into admin_actions (id, at, operator, kind, detail) select gen_random_uuid(), now() - n * interval '1 minute', 'admin', 'note', 'row-' || n || ';' from generate_series(1, 150) n");
    const first = await world.get("/admin/actions");
    expect([...first.matchAll(/row-\d+;/g)]).toHaveLength(99);
    expect(first).toContain('href="/admin/actions?page=2"');
    const second = await world.get("/admin/actions?page=2");
    expect([...second.matchAll(/row-\d+;/g)]).toHaveLength(51);
    expect(second).toContain('href="/admin/actions?page=1"');
    expect(second).not.toContain("page=3");
    for (const bad of ["0", "x", "1.5"]) expect((await world.app.inject({ url: `/admin/actions?page=${bad}`, headers: { authorization: login } })).statusCode).toBe(400);
  });

  it("renders before the first action, and says when actions are off", async () => {
    const on = await setUp();
    expect(await on.get("/admin/actions")).toContain("Nothing done yet.");
    const off = await setUp({ actions: undefined });
    const body = await off.get("/admin/actions");
    expect(body).toContain("Actions are off");
    expect(body).toContain("Nothing done yet.");
  });
});
