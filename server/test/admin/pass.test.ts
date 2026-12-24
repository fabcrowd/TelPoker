// Signing in with an admin pass and the gate in front of the dashboard. A made-up reader of the pass contract, an injected
// clock, and real signatures from accounts made here.
import { createHash, randomUUID } from "node:crypto";
import { ADIRI_PRESET_ENV, loadTelcoinNetwork } from "@telcoinpoker/shared";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { AdminActions } from "../../src/admin/actions";
import { buildAdminApp, postAction, type AdminAppDeps } from "../../src/admin/app";
import type { PageModule } from "../../src/admin/context";
import type { PassReader } from "../../src/admin/pass/chain";
import { createSignIn } from "../../src/admin/pass/signIn";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const ORIGIN = "https://site.example";
const PASSWORD = "correct-horse-battery-staple";
const NO_PASS = "This wallet holds no admin pass.";
const HTML_ACCEPT = "text/html,application/xhtml+xml,*/*";
const basic = (user: string, password: string): string => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
const account = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());

let db: Db;
beforeAll(async () => void (db = await freshDb()));
afterAll(() => db.close());

function fakeReader() {
  const state = { holding: new Set<string>(), down: false, reads: 0 };
  const reader: PassReader = {
    holds: async (address) => {
      state.reads++;
      if (state.down) throw new Error("https://private-rpc.example/secret is down");
      return state.holding.has(address.toLowerCase());
    },
    holders: async () => [...state.holding].map((address, i) => ({ address, id: BigInt(i + 1) })),
    issuer: async () => [...state.holding][0] ?? addr(0),
  };
  return { state, reader };
}

function setup({ password = PASSWORD, username = "", webOrigin = ORIGIN, modules = [] as PageModule[], actions = undefined as AdminAppDeps["actions"], database = db } = {}) {
  const clock = { at: Date.parse("2026-12-24T12:00:00Z") };
  const { state, reader } = fakeReader();
  const app = buildAdminApp({
    db: database,
    username,
    password,
    serverUrl: "http://unused",
    houseBots: new Set(),
    serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
    now: () => clock.at,
    modules,
    actions,
    adminPass: { reader, address: addr(0x9a55), network: loadTelcoinNetwork(ADIRI_PRESET_ENV), webOrigin, db: database },
  });
  const post = (url: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, headers: { "content-type": "application/x-www-form-urlencoded", origin: webOrigin, ...headers }, payload: new URLSearchParams(fields).toString() });
  const challenge = async (address: string): Promise<{ nonce: string; message: string }> => (await post("/admin/login/nonce", { address })).json();
  const signIn = async (who: PrivateKeyAccount) => {
    const { nonce, message } = await challenge(who.address);
    return post("/admin/login", { nonce, signature: await who.signMessage({ message }) });
  };
  /** The cookie header of a fresh session of a wallet that holds a pass. */
  const session = async (who = account()): Promise<{ who: PrivateKeyAccount; cookie: string }> => {
    state.holding.add(who.address.toLowerCase());
    const res = await signIn(who);
    expect(res.statusCode).toBe(200);
    return { who, cookie: String(res.headers["set-cookie"]).split(";")[0] as string };
  };
  const view = (url: string, headers: Record<string, string> = {}) => app.inject({ url, headers: { accept: HTML_ACCEPT, ...headers } });
  const rows = async (address: string): Promise<number> => (await database.query("select 1 from admin_sessions where address = $1", [address.toLowerCase()])).length;
  return { app, clock, state, reader, post, challenge, signIn, session, view, rows };
}

describe("the message to sign", () => {
  it("names the site, the chain and a nonce, for 10 minutes", async () => {
    const { challenge } = setup();
    const who = account();
    const { nonce, message } = await challenge(who.address.toLowerCase());
    const parsed = parseSiweMessage(message);
    expect(parsed).toMatchObject({ domain: "site.example", uri: `${ORIGIN}/admin`, chainId: 2017, nonce, address: who.address, version: "1" });
    expect(parsed.statement).toBe("Sign in to the TelcoinPoker admin dashboard. This signature moves nothing and costs nothing.");
    expect((parsed.expirationTime?.getTime() ?? 0) - (parsed.issuedAt?.getTime() ?? 0)).toBe(10 * 60_000);
  });

  it("works once", async () => {
    const { state, post, challenge } = setup();
    const who = account();
    state.holding.add(who.address.toLowerCase());
    const { nonce, message } = await challenge(who.address);
    const signature = await who.signMessage({ message });
    expect((await post("/admin/login", { nonce, signature })).statusCode).toBe(200);
    const again = await post("/admin/login", { nonce, signature });
    expect([again.statusCode, again.headers["set-cookie"]]).toEqual([401, undefined]);
  });

  it("is used up by a wrong signature too", async () => {
    const { state, post, challenge } = setup();
    const who = account();
    state.holding.add(who.address.toLowerCase());
    const { nonce, message } = await challenge(who.address);
    expect((await post("/admin/login", { nonce, signature: await account().signMessage({ message }) })).statusCode).toBe(401);
    expect((await post("/admin/login", { nonce, signature: await who.signMessage({ message }) })).statusCode).toBe(401);
    expect(state.reads).toBe(0);
  });

  it("is refused after 10 minutes", async () => {
    const { clock, state, post, challenge } = setup();
    const who = account();
    state.holding.add(who.address.toLowerCase());
    const { nonce, message } = await challenge(who.address);
    clock.at += 10 * 60_000;
    expect((await post("/admin/login", { nonce, signature: await who.signMessage({ message }) })).statusCode).toBe(401);
    expect(state.reads).toBe(0);
  });

  it("refuses another account, another domain and another chain, before any chain read", async () => {
    const { state, post, challenge } = setup();
    const who = account();
    state.holding.add(who.address.toLowerCase());
    for (const change of [{ domain: "evil.example" }, { chainId: 1 }]) {
      const { nonce, message } = await challenge(who.address);
      const parsed = parseSiweMessage(message);
      const other = createSiweMessage({ ...(parsed as Parameters<typeof createSiweMessage>[0]), ...change });
      expect(other).not.toBe(message);
      // The message the client sends back is not looked at.
      const res = await post("/admin/login", { nonce, signature: await who.signMessage({ message: other }), message: other });
      expect([res.statusCode, res.headers["set-cookie"]]).toEqual([401, undefined]);
      expect(res.body).toContain("contracts are not supported");
    }
    // The long signature of a wallet that is a contract.
    const { nonce } = await challenge(who.address);
    const res = await post("/admin/login", { nonce, signature: `0x${"ab".repeat(200)}` });
    expect([res.statusCode, res.body.includes("contracts are not supported")]).toEqual([401, true]);
    expect(state.reads).toBe(0);
  });

  it("keeps at most 500 outstanding, and drops the oldest", async () => {
    const signIn = createSignIn({ webOrigin: ORIGIN, chainId: 2017, now: () => 0 });
    const who = account();
    const made = Array.from({ length: 501 }, () => signIn.challenge(who.address));
    const verify = async (i: number) => signIn.verify(made[i]?.nonce as string, await who.signMessage({ message: made[i]?.message as string }));
    expect(await verify(0)).toBeNull();
    expect(await verify(1)).toBe(who.address.toLowerCase());
    expect(await verify(500)).toBe(who.address.toLowerCase());
  });

  it("is given for an address only, and only to the site's own pages", async () => {
    const { post } = setup();
    expect((await post("/admin/login/nonce", { address: "0x12" })).statusCode).toBe(400);
    for (const origin of ["https://evil.example", "null", ""]) {
      for (const url of ["/admin/login/nonce", "/admin/login", "/admin/logout"]) {
        expect([url, origin, (await post(url, { address: addr(1), nonce: "x", signature: "0x" }, { origin })).statusCode]).toEqual([url, origin, 403]);
      }
    }
  });
});

describe("signing in", () => {
  it("gives a holder a cookie that scripts cannot read, and stores only its hash", async () => {
    const { signIn, state } = setup();
    const who = account();
    state.holding.add(who.address.toLowerCase());
    const res = await signIn(who);
    expect([res.statusCode, res.json()]).toEqual([200, { to: "/admin" }]);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/^tp_admin=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/admin; Max-Age=43200; Secure$/);
    const token = cookie.slice("tp_admin=".length, cookie.indexOf(";"));
    const [row] = await db.query<{ token_hash: string; address: string }>("select token_hash, address from admin_sessions where address = $1", [who.address.toLowerCase()]);
    expect(row).toEqual({ token_hash: createHash("sha256").update(token).digest("hex"), address: who.address.toLowerCase() });
  });

  it("leaves Secure off for a site without https", async () => {
    const { signIn, state } = setup({ webOrigin: "http://127.0.0.1:4310" });
    const who = account();
    state.holding.add(who.address.toLowerCase());
    expect(String((await signIn(who)).headers["set-cookie"])).toMatch(/; Max-Age=43200$/);
  });

  it("tells a wallet without a pass, remembers it for 30 seconds, and then asks again", async () => {
    const { signIn, state, clock, rows } = setup();
    const who = account();
    for (let i = 0; i < 3; i++) {
      const res = await signIn(who);
      expect([res.statusCode, res.body, res.headers["set-cookie"]]).toEqual([403, NO_PASS, undefined]);
    }
    expect(state.reads).toBe(1);
    expect(await rows(who.address)).toBe(0);
    state.holding.add(who.address.toLowerCase());
    clock.at += 29_000;
    expect((await signIn(who)).statusCode).toBe(403);
    clock.at += 2_000;
    expect((await signIn(who)).statusCode).toBe(200);
  });

  it("asks the chain at most 30 times a minute for all strangers together", async () => {
    const { signIn, state, clock } = setup();
    for (let i = 0; i < 30; i++) expect((await signIn(account())).statusCode).toBe(403);
    expect((await signIn(account())).statusCode).toBe(429);
    expect(state.reads).toBe(30);
    clock.at += 60_000;
    expect((await signIn(account())).statusCode).toBe(403);
  });

  it("answers 503 while the chain cannot be read, and never says where it asked", async () => {
    const { signIn, state } = setup();
    state.down = true;
    const res = await signIn(account());
    expect([res.statusCode, res.headers["set-cookie"]]).toEqual([503, undefined]);
    expect(res.body).not.toContain("private-rpc");
  });

  it("shows the sign-in page, its script and the style without a login", async () => {
    const { view } = setup();
    const page = await view("/admin/login");
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain("Sign in with your wallet");
    expect(page.body).toContain('<script src="/admin/login.js" defer></script>');
    expect(page.body).toContain('href="/admin?password=1"');
    expect(page.body).not.toMatch(/<script>|<style>| style="/);
    for (const url of ["/admin/login.js", "/admin/style.css"]) expect((await view(url)).statusCode).toBe(200);
  });

  it("offers no password when none is configured", async () => {
    const { view } = setup({ password: "" });
    expect((await view("/admin/login")).body).not.toContain("password");
  });
});

describe("the gate", () => {
  it("sends a page view without a login to the sign-in page, and answers the rest as before", async () => {
    const { view, app } = setup();
    for (const url of ["/admin", "/admin?q=a", "/admin/players", "/nowhere"]) {
      const res = await view(url);
      expect([url, res.statusCode, res.headers.location]).toEqual([url, 303, "/admin/login"]);
    }
    for (const options of [{ url: "/admin" }, { url: "/admin/app.js" }, { method: "POST" as const, url: "/admin/gift", headers: { accept: HTML_ACCEPT } }]) {
      const res = await app.inject(options);
      expect([res.statusCode, res.body]).toEqual([401, "Password required."]);
      expect(res.headers["www-authenticate"]).toMatch(/^Basic /);
    }
    expect((await app.inject("/healthz")).statusCode).toBe(200);
  });

  it("never sends a Basic challenge without a password, and lets no empty one in", async () => {
    const { view, app } = setup({ password: "" });
    for (const authorization of [undefined, basic("", ""), basic("admin", "")]) {
      const headers: Record<string, string> = authorization === undefined ? {} : { authorization };
      const res = await app.inject({ url: "/admin", headers });
      expect([res.statusCode, res.headers["www-authenticate"]]).toEqual([401, undefined]);
      expect((await view("/admin", headers)).statusCode).toBe(303);
      expect((await view("/admin?password=1", headers)).statusCode).toBe(303);
    }
  });

  it("lets the password in as before, and challenges at the link for it", async () => {
    const { view, state } = setup();
    const authorization = basic("admin", PASSWORD);
    expect((await view("/admin", { authorization })).statusCode).toBe(200);
    for (const headers of [{}, { authorization: basic("admin", "wrong") }] as Record<string, string>[]) {
      const res = await view("/admin?password=1", headers);
      expect([res.statusCode, res.headers["www-authenticate"]?.toString().slice(0, 6)]).toEqual([401, "Basic "]);
    }
    const done = await view("/admin?password=1", { authorization });
    expect([done.statusCode, done.headers.location]).toEqual([303, "/admin"]);
    expect(state.reads).toBe(0);
  });

  it("keeps the lockout, and lets a wallet session in beside it", async () => {
    const { view, session } = setup();
    const { cookie } = await session();
    for (let i = 0; i < 20; i++) await view("/admin", { authorization: basic("a", `guess-${i}`) });
    expect((await view("/admin", { authorization: basic("a", PASSWORD) })).statusCode).toBe(429);
    expect((await view("/admin", { cookie })).statusCode).toBe(200);
  });

  it("asks the chain again only when the last answer is older than 30 seconds", async () => {
    const { view, session, state, clock } = setup();
    const { cookie } = await session();
    const read = state.reads;
    clock.at += 29_000;
    expect((await view("/admin", { cookie })).statusCode).toBe(200);
    expect(state.reads).toBe(read);
    clock.at += 2_000;
    expect((await view("/admin", { cookie })).statusCode).toBe(200);
    expect(state.reads).toBe(read + 1);
    expect((await view("/admin", { cookie })).statusCode).toBe(200);
    expect(state.reads).toBe(read + 1);
  });

  it("puts a revoked wallet out, and deletes all its sessions", async () => {
    const { view, session, state, clock, rows } = setup();
    const first = await session();
    const second = await session(first.who);
    const other = await session();
    expect(await rows(first.who.address)).toBe(2);
    state.holding.delete(first.who.address.toLowerCase());
    clock.at += 31_000;
    const res = await view("/admin", { cookie: first.cookie });
    expect([res.statusCode, res.headers.location]).toEqual([303, "/admin/login"]);
    expect(await rows(first.who.address)).toBe(0);
    expect((await view("/admin", { cookie: second.cookie })).statusCode).toBe(303);
    expect((await view("/admin", { cookie: other.cookie })).statusCode).toBe(200);
  });

  it("answers 503 while the chain cannot be read, and keeps the session", async () => {
    const { view, session, state, clock, rows, app } = setup();
    const { who, cookie } = await session();
    state.down = true;
    clock.at += 31_000;
    for (let i = 0; i < 2; i++) {
      const res = await view("/admin", { cookie });
      expect(res.statusCode).toBe(503);
      expect(res.body).toContain("The pass cannot be checked right now.");
      expect(res.body).toContain("The password still works.");
      expect(res.body).not.toContain("private-rpc");
    }
    expect((await app.inject({ url: "/admin/app.js", headers: { cookie } })).statusCode).toBe(503);
    expect(await rows(who.address)).toBe(1);
    expect((await view("/admin", { authorization: basic("a", PASSWORD) })).statusCode).toBe(200);
    state.down = false;
    expect((await view("/admin", { cookie })).statusCode).toBe(200);
  });

  it("does not mention a password that is not configured", async () => {
    const { view, session, state, clock } = setup({ password: "" });
    const { cookie } = await session();
    state.down = true;
    clock.at += 31_000;
    const res = await view("/admin", { cookie });
    expect([res.statusCode, res.body.includes("password")]).toEqual([503, false]);
  });

  it("ends a session after 12 hours, and refuses a made-up one", async () => {
    const { view, session, clock, rows } = setup();
    const { who, cookie } = await session();
    expect((await view("/admin", { cookie: `tp_admin=${"0".repeat(64)}` })).statusCode).toBe(303);
    clock.at += 12 * 60 * 60_000;
    expect((await view("/admin", { cookie })).statusCode).toBe(303);
    expect(await rows(who.address)).toBe(0);
  });

  it("signs out: the session is gone, and the cookie with it", async () => {
    const { view, session, post, rows } = setup();
    const { who, cookie } = await session();
    const res = await post("/admin/logout", {}, { cookie });
    expect([res.statusCode, res.headers.location]).toEqual([303, "/admin/login"]);
    expect(String(res.headers["set-cookie"])).toBe("tp_admin=; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=0; Secure");
    expect(await rows(who.address)).toBe(0);
    expect((await view("/admin", { cookie })).statusCode).toBe(303);
  });

  it("shows who is signed in, with a sign-out button for a wallet only", async () => {
    const { view, session } = setup({ username: "Owner1" });
    const { who, cookie } = await session();
    const wallet = (await view("/admin", { cookie })).body;
    expect(wallet).toContain(who.address.toLowerCase());
    expect(wallet).toContain('action="/admin/logout"');
    expect(wallet).toContain('<a href="/admin/admins">Admins</a>');
    const password = (await view("/admin", { authorization: basic("Owner1", PASSWORD) })).body;
    expect(password).toContain("Owner1");
    expect(password).not.toContain('action="/admin/logout"');
  });

  it("names who acted in the log, for both ways in", async () => {
    const own = await freshDb();
    const log = new AdminActions(own);
    const noting: PageModule = (app, ctx) =>
      postAction(app, ctx, {
        path: "/admin/note",
        body: z.object({ id: z.uuid() }),
        handle: async (req, { id }) => {
          await ctx.actions?.run({ id, operator: ctx.operator(req), kind: "note", target: null, detail: "" }, async () => undefined);
          return "/admin";
        },
      });
    const { post, session } = setup({ database: own, modules: [noting], actions: { log, webOrigin: ORIGIN }, username: "Owner1" });
    const { who, cookie } = await session();
    expect((await post("/admin/note", { id: randomUUID() }, { cookie })).statusCode).toBe(303);
    // A browser can still hold an old password beside the cookie: the wallet is who acted.
    expect((await post("/admin/note", { id: randomUUID() }, { cookie, authorization: basic("Owner1", "old-password-old") })).statusCode).toBe(303);
    expect((await post("/admin/note", { id: randomUUID() }, { authorization: basic("Owner1", PASSWORD) })).statusCode).toBe(303);
    expect((await post("/admin/note", { id: randomUUID() }, { cookie, origin: "https://evil.example" })).statusCode).toBe(403);
    const operators = (await log.list(null, 10)).map((r) => r.operator).sort();
    expect(operators).toEqual([who.address.toLowerCase(), who.address.toLowerCase(), "Owner1"].sort());
    await own.close();
  });

  it("is as before without a pass contract", async () => {
    const app = buildAdminApp({ db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => ({ ready: null, tables: null, claimWei: null }) });
    for (const url of ["/admin", "/admin/login", "/admin/login.js", "/admin/admins"]) {
      expect((await app.inject({ url, headers: { accept: HTML_ACCEPT } })).statusCode).toBe(401);
    }
    const authorization = basic("a", PASSWORD);
    for (const url of ["/admin/login", "/admin/admins"]) expect((await app.inject({ url, headers: { authorization } })).statusCode).toBe(404);
    const body = (await app.inject({ url: "/admin", headers: { authorization } })).body;
    expect(body).not.toContain("Signed in as");
    expect(body).not.toContain("/admin/admins");
  });
});
