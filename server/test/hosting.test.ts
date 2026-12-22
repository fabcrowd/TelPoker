// What the API needs to be hosted on its own host behind a proxy: CORS, cookie domain, client address, health, headers.
import type { FastifyInstance } from "fastify";
import { Writable } from "node:stream";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp, type AppDeps } from "../src/http/app";
import { limitKey } from "../src/http/clientAddress";
import type { TableHealth } from "../src/http/health";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const WEB = "https://telcoinpoker.com";
const SECRET = "s".repeat(40);
const PROXY = "127.0.0.1";
const AUTH_LIMIT = 10;
const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: WEB, TELCOIN_NETWORK: "adiri" };

describe("hosting", () => {
  let db: Db;
  let app: FastifyInstance | undefined;

  beforeAll(async () => {
    db = await freshDb();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  afterAll(async () => {
    await db.close();
  });

  async function build(env: Record<string, string> = {}, deps: Partial<AppDeps> = {}): Promise<FastifyInstance> {
    app = await buildApp({ config: loadConfig({ ...base, ...env }), db, ...deps });
    return app;
  }

  describe("CORS", () => {
    const preflight = (instance: FastifyInstance, origin: string) =>
      instance.inject({
        method: "OPTIONS",
        url: "/api/me/profile",
        headers: { origin, "access-control-request-method": "PATCH", "access-control-request-headers": "content-type" },
      });

    it("answers the preflight of the web origin with credentials", async () => {
      const res = await preflight(await build(), WEB);
      expect(res.statusCode).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe(WEB);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
      expect(res.headers["access-control-allow-methods"]).toBe("GET, POST, PATCH");
      expect(res.headers["access-control-allow-headers"]).toBe("content-type");
      expect(res.headers.vary).toMatch(/Origin/i);
    });

    it("allows the web origin on answers and on errors, the rate limit included", async () => {
      const instance = await build();
      const ok = await instance.inject({ method: "GET", url: "/api/leaderboard", headers: { origin: WEB } });
      const denied = await instance.inject({ method: "GET", url: "/api/me", headers: { origin: WEB } });
      expect([ok.statusCode, denied.statusCode]).toEqual([200, 401]);
      const post = () => instance.inject({ method: "POST", url: "/api/auth/challenge", headers: { origin: WEB }, payload: { address: addr(1) } });
      for (let i = 0; i < AUTH_LIMIT; i++) await post();
      const limited = await post();
      expect(limited.statusCode).toBe(429);
      for (const res of [ok, denied, limited]) {
        expect(res.headers["access-control-allow-origin"]).toBe(WEB);
        expect(res.headers["access-control-allow-credentials"]).toBe("true");
      }
    });

    it("allows nothing to any other origin", async () => {
      const instance = await build();
      for (const origin of ["https://evil.example", "https://api.telcoinpoker.com", "http://telcoinpoker.com", "https://telcoinpoker.com.evil.example", "null"]) {
        const pre = await preflight(instance, origin);
        const get = await instance.inject({ method: "GET", url: "/api/leaderboard", headers: { origin } });
        expect(pre.statusCode, origin).toBe(404);
        for (const res of [pre, get]) {
          expect(res.headers["access-control-allow-origin"], origin).toBeUndefined();
          expect(res.headers["access-control-allow-credentials"], origin).toBeUndefined();
          expect(res.headers.vary, origin).toMatch(/Origin/i);
        }
      }
    });

    it("keeps the CSRF check", async () => {
      const instance = await build();
      for (const headers of [{ origin: "https://evil.example" }, {}]) {
        const res = await instance.inject({ method: "POST", url: "/api/auth/logout", headers });
        expect(res.statusCode).toBe(403);
      }
    });
  });

  describe("COOKIE_DOMAIN", () => {
    async function cookies(env: Record<string, string>): Promise<{ login: string; logout: string }> {
      const instance = await build(env);
      const account = privateKeyToAccount(generatePrivateKey());
      const headers = { origin: WEB };
      const ch = await instance.inject({ method: "POST", url: "/api/auth/challenge", headers, payload: { address: account.address } });
      const { message } = (ch.json() as { data: { message: string } }).data;
      const payload = { message, signature: await account.signMessage({ message }) };
      const login = await instance.inject({ method: "POST", url: "/api/auth/verify", headers, payload });
      expect(login.statusCode).toBe(200);
      const logout = await instance.inject({ method: "POST", url: "/api/auth/logout", headers });
      return { login: String(login.headers["set-cookie"]), logout: String(logout.headers["set-cookie"]) };
    }

    it("puts the domain on the session cookie and on the cookie that clears it", async () => {
      const { login, logout } = await cookies({ COOKIE_DOMAIN: "telcoinpoker.com" });
      for (const cookie of [login, logout]) {
        expect(cookie).toMatch(/Domain=telcoinpoker\.com(;|$)/);
        for (const part of [/Path=\//, /HttpOnly/, /Secure/, /SameSite=Lax/]) expect(cookie).toMatch(part);
      }
      expect(logout).toMatch(/tp_session=;/);
    });

    it("stays host-only when unset", async () => {
      const { login, logout } = await cookies({});
      expect(login + logout).not.toMatch(/Domain=/i);
    });
  });

  describe("client address", () => {
    const challenge = (instance: FastifyInstance, headers: Record<string, string>) =>
      instance.inject({
        method: "POST", url: "/api/auth/challenge", remoteAddress: PROXY, payload: { address: addr(1) },
        headers: { origin: WEB, "x-forwarded-for": "198.51.100.1", ...headers },
      });
    const statuses = async (instance: FastifyInstance, headers: (i: number) => Record<string, string>): Promise<number[]> => {
      const out: number[] = [];
      for (let i = 0; i <= AUTH_LIMIT; i++) out.push((await challenge(instance, headers(i))).statusCode);
      return out;
    };

    it("takes the visitor's address from a caller that knows the secret", async () => {
      const instance = await build({ SSR_SHARED_SECRET: SECRET });
      const auth = { "x-tp-ssr-secret": SECRET };
      expect((await statuses(instance, () => ({ ...auth, "x-tp-client-ip": "203.0.113.1" }))).at(-1)).toBe(429);
      expect((await challenge(instance, { ...auth, "x-tp-client-ip": "203.0.113.2" })).statusCode).toBe(200);
      // The visitor's own browser shares the bucket of the server-to-server calls made for it.
      expect((await challenge(instance, { "x-forwarded-for": "203.0.113.1" })).statusCode).toBe(429);
    });

    it.each([
      ["a wrong secret", { SSR_SHARED_SECRET: SECRET }, "x".repeat(40)],
      ["a prefix of the secret", { SSR_SHARED_SECRET: SECRET }, SECRET.slice(1)],
      ["no secret in the request", { SSR_SHARED_SECRET: SECRET }, undefined],
      ["no secret in the config", {}, SECRET],
      ["an empty secret on both sides", { SSR_SHARED_SECRET: "" }, ""],
    ])("ignores the header with %s", async (_name, env, sent) => {
      const instance = await build(env as Record<string, string>);
      const result = await statuses(instance, (i) => ({
        "x-tp-client-ip": `203.0.113.${i}`,
        ...(sent === undefined ? {} : { "x-tp-ssr-secret": sent }),
      }));
      expect(result.at(-1)).toBe(429);
    });

    it("falls back to the connection's address when the header is not an IP", async () => {
      const instance = await build({ SSR_SHARED_SECRET: SECRET });
      const result = await statuses(instance, (i) => ({ "x-tp-ssr-secret": SECRET, "x-tp-client-ip": `visitor-${i}` }));
      expect(result.at(-1)).toBe(429);
    });

    it("groups an IPv6 /64 and reads a mapped IPv4 address as IPv4", () => {
      expect(limitKey("2001:db8:1:2:aaaa::1")).toBe(limitKey("2001:DB8:1:2::ffff"));
      expect(limitKey("2001:db8:1:2::1")).not.toBe(limitKey("2001:db8:1:3::1"));
      expect(limitKey("::ffff:198.51.100.7")).toBe("198.51.100.7");
      expect(limitKey("198.51.100.7")).toBe("198.51.100.7");
      expect(limitKey("::1")).toBe(limitKey("::1"));
      expect(limitKey("fe80::1%eth0")).toBe(limitKey("fe80::2"));
    });

    it("never logs the secret", async () => {
      let log = "";
      const stream = new Writable({
        write(chunk, _encoding, done) {
          log += String(chunk);
          done();
        },
      });
      const failing: Db = { ...db, query: async () => Promise.reject(new Error("boom")) };
      const instance = await build({ SSR_SHARED_SECRET: SECRET }, { db: failing, logger: { stream } });
      const res = await instance.inject({ method: "GET", url: "/api/leaderboard", headers: { "x-tp-ssr-secret": SECRET, "x-tp-client-ip": "203.0.113.9" } });
      expect(res.statusCode).toBe(500);
      expect(log).toContain("unhandled error");
      expect(log).not.toContain(SECRET);
    });
  });

  describe("health", () => {
    const RELAYER = "0x00000000000000000000000000000000000000B1";
    const health = (state: "running" | "halted" | "stopping", balanceWei: bigint | null = 5n, low = false): TableHealth => ({
      tables: () => [{ table: 1, state }],
      relayer: () => ({ address: RELAYER, balanceWei, low }),
    });

    it("/healthz needs no database and is never rate limited", async () => {
      const dead: Db = { ...db, query: () => new Promise(() => undefined) };
      const instance = await build({}, { db: dead });
      for (let i = 0; i < 400; i++) {
        const res = await instance.inject({ method: "GET", url: "/healthz" });
        if (res.statusCode !== 200) expect.unreachable(`request ${i} got ${res.statusCode}`);
        if (i === 0) expect(res.json()).toEqual({ ok: true });
      }
    });

    it("/readyz is ready with the table service off", async () => {
      const res = await (await build()).inject({ method: "GET", url: "/readyz" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, database: true, tables: [], relayerAddress: null, relayerBalanceWei: null, relayerLow: false });
    });

    it("/readyz lists the tables and the relayer, and a low balance keeps it ready", async () => {
      const res = await (await build({}, { health: health("running", 12_345_678_901_234_567_890n, true) })).inject({ method: "GET", url: "/readyz" });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        ok: true,
        database: true,
        tables: [{ table: 1, state: "running" }],
        relayerAddress: RELAYER,
        relayerBalanceWei: "12345678901234567890",
        relayerLow: true,
      });
    });

    it("/readyz fails for a halted table, not for a stopping one", async () => {
      const halted = await (await build({}, { health: health("halted", null) })).inject({ method: "GET", url: "/readyz" });
      expect(halted.statusCode).toBe(503);
      expect(halted.json()).toMatchObject({ ok: false, database: true, tables: [{ table: 1, state: "halted" }], relayerBalanceWei: null });
      await app?.close();
      const stopping = await (await build({}, { health: health("stopping") })).inject({ method: "GET", url: "/readyz" });
      expect(stopping.statusCode).toBe(200);
    });

    it("/readyz fails when the database refuses, and within about 2 s when it hangs", async () => {
      const refusing: Db = { ...db, query: async () => Promise.reject(new Error("down")) };
      const refused = await (await build({}, { db: refusing })).inject({ method: "GET", url: "/readyz" });
      expect(refused.statusCode).toBe(503);
      expect(refused.json()).toMatchObject({ ok: false, database: false });
      expect(refused.body).not.toContain("down");
      await app?.close();
      const hanging: Db = { ...db, query: () => new Promise(() => undefined) };
      const instance = await build({}, { db: hanging });
      const start = Date.now();
      const hung = await instance.inject({ method: "GET", url: "/readyz" });
      expect(hung.statusCode).toBe(503);
      expect(Date.now() - start).toBeGreaterThan(1_800);
      expect(Date.now() - start).toBeLessThan(3_500);
    });
  });

  describe("headers and body limit", () => {
    it("sets the security headers on every kind of answer", async () => {
      const instance = await build();
      const answers = await Promise.all([
        instance.inject({ method: "GET", url: "/healthz" }),
        instance.inject({ method: "GET", url: "/api/leaderboard" }),
        instance.inject({ method: "GET", url: "/api/me" }),
        instance.inject({ method: "GET", url: "/nowhere" }),
        instance.inject({ method: "POST", url: "/api/auth/logout" }),
        instance.inject({ method: "OPTIONS", url: "/api/me", headers: { origin: WEB, "access-control-request-method": "GET" } }),
      ]);
      expect(answers.map((r) => r.statusCode)).toEqual([200, 200, 401, 404, 403, 204]);
      for (const { headers } of answers) {
        expect(headers["x-content-type-options"]).toBe("nosniff");
        expect(headers["referrer-policy"]).toBe("no-referrer");
        expect(headers["x-frame-options"]).toBe("DENY");
        expect(headers["cross-origin-resource-policy"]).toBe("same-site");
        expect(headers["strict-transport-security"]).toBe("max-age=31536000");
        expect(headers["cache-control"]).toBe("no-store");
      }
    });

    it("leaves out Strict-Transport-Security for an http origin", async () => {
      const res = await (await build({ WEB_ORIGIN: TEST_ORIGIN })).inject({ method: "GET", url: "/healthz" });
      expect(res.headers["strict-transport-security"]).toBeUndefined();
      expect(res.headers["x-frame-options"]).toBe("DENY");
    });

    it("refuses a body over 16 KiB before it reads the fields", async () => {
      const res = await (await build()).inject({
        method: "POST", url: "/api/auth/challenge", headers: { origin: WEB }, payload: { address: addr(1), extra: "a".repeat(16 * 1024) },
      });
      expect(res.statusCode).toBe(413);
    });
  });
});
