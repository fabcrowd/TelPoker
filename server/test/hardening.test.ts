import type { FastifyInstance } from "fastify";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, type ServerConfig } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { addr, freshDb, TEST_ORIGIN, testConfig } from "./helpers";

interface Body {
  success: boolean;
  data?: { message?: string; [key: string]: unknown };
  error?: { code: string; message: string };
}

const TRUSTED_PEER = "127.0.0.1";
const AUTH_LIMIT = 10;

describe("hardening", () => {
  let db: Db;
  let config: ServerConfig;
  let app: FastifyInstance | undefined;

  beforeAll(async () => {
    db = await freshDb();
    config = testConfig();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });
  afterAll(async () => {
    await db.close();
  });

  const json = (res: { json: () => unknown }): Body => res.json() as Body;
  const challenge = (
    instance: FastifyInstance,
    peer: string,
    forwardedFor: string | undefined,
    origin = TEST_ORIGIN,
    address: string = addr(1),
  ) =>
    instance.inject({
      method: "POST",
      url: "/api/auth/challenge",
      payload: { address },
      remoteAddress: peer,
      headers: { origin, ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}) },
    });
  const exhaust = async (instance: FastifyInstance, peer: string, forwardedFor: () => string | undefined) => {
    for (let i = 0; i < AUTH_LIMIT; i++) expect((await challenge(instance, peer, forwardedFor())).statusCode).toBe(200);
  };

  describe("rate limit keys (trustProxy)", () => {
    it("gives two clients behind a trusted proxy separate auth buckets", async () => {
      app = await buildApp({ config, db });
      await exhaust(app, TRUSTED_PEER, () => "198.51.100.1");
      expect((await challenge(app, TRUSTED_PEER, "198.51.100.1")).statusCode).toBe(429);
      expect((await challenge(app, TRUSTED_PEER, "198.51.100.2")).statusCode).toBe(200);
    });

    it("limits the same forwarded client across requests", async () => {
      app = await buildApp({ config, db });
      await exhaust(app, TRUSTED_PEER, () => "198.51.100.3");
      const res = await challenge(app, TRUSTED_PEER, "198.51.100.3");
      expect(res.statusCode).toBe(429);
      expect(json(res).error?.code).toBe("RATE_LIMITED");
    });

    it("ignores x-forwarded-for from a peer that is not a trusted proxy", async () => {
      app = await buildApp({ config, db });
      let n = 0;
      await exhaust(app, "203.0.113.50", () => `198.51.100.${100 + n++}`);
      expect((await challenge(app, "203.0.113.50", "198.51.100.200")).statusCode).toBe(429);
      expect((await challenge(app, "203.0.113.51", "198.51.100.1")).statusCode).toBe(200);
    });

    it("lets the right-most untrusted address decide, not a forged left-most entry", async () => {
      app = await buildApp({ config, db });
      let n = 0;
      await exhaust(app, TRUSTED_PEER, () => `6.6.6.${n++}, 198.51.100.77`);
      expect((await challenge(app, TRUSTED_PEER, "6.6.6.250, 198.51.100.77")).statusCode).toBe(429);
      expect((await challenge(app, TRUSTED_PEER, "6.6.6.250, 198.51.100.78")).statusCode).toBe(200);
    });

    it("honors a configured CIDR list instead of the loopback default", async () => {
      const custom = loadConfig({
        DATABASE_URL: "pglite:memory",
        WEB_ORIGIN: TEST_ORIGIN,
        TELCOIN_NETWORK: "mainnet",
        TRUSTED_PROXIES: "10.1.0.0/16",
      });
      app = await buildApp({ config: custom, db });
      await exhaust(app, "10.1.2.3", () => "198.51.100.9");
      expect((await challenge(app, "10.1.2.3", "198.51.100.9")).statusCode).toBe(429);
      expect((await challenge(app, "10.1.2.3", "198.51.100.10")).statusCode).toBe(200);
      // Loopback is no longer trusted here, so its forwarded header does not pick the bucket.
      expect((await challenge(app, TRUSTED_PEER, "198.51.100.9")).statusCode).toBe(200);
    });
  });

  describe("excluded players have no public profile", () => {
    const createPlayer = async (instance: FastifyInstance, username: string): Promise<`0x${string}`> => {
      const account = privateKeyToAccount(generatePrivateKey());
      const ch = json(await challenge(instance, TRUSTED_PEER, `203.0.113.${username.length}`, TEST_ORIGIN, account.address));
      const message = ch.data?.message as string;
      const verify = await instance.inject({
        method: "POST",
        url: "/api/auth/verify",
        remoteAddress: TRUSTED_PEER,
        headers: { origin: TEST_ORIGIN, "x-forwarded-for": `203.0.113.${username.length + 100}` },
        payload: { message, signature: await account.signMessage({ message }) },
      });
      const token = verify.cookies.find((c) => c.name === "tp_session")?.value ?? "";
      const created = await instance.inject({
        method: "POST",
        url: "/api/me/profile",
        remoteAddress: TRUSTED_PEER,
        headers: { origin: TEST_ORIGIN, cookie: `tp_session=${token}`, "x-forwarded-for": `203.0.113.${username.length + 100}` },
        payload: { username, country: "NL" },
      });
      expect(created.statusCode).toBe(200);
      return account.address.toLowerCase() as `0x${string}`;
    };
    const profile = (instance: FastifyInstance, name: string) =>
      instance.inject({ method: "GET", url: `/api/players/${name}` });

    it.each(["staff", "self_excluded", "compliance"] as const)("returns the unknown-player 404 for %s", async (reason) => {
      app = await buildApp({ config, db });
      const name = `excl_${reason.slice(0, 4)}`;
      const address = await createPlayer(app, name);
      expect((await profile(app, name)).statusCode).toBe(200);
      await db.query("update players set excluded_reason = $2 where address = $1", [address, reason]);
      const excluded = await profile(app, name);
      const unknown = await profile(app, "nobody_known_x");
      expect(excluded.statusCode).toBe(404);
      expect(excluded.body).toBe(unknown.body);
      expect(json(excluded).error?.code).toBe("NOT_FOUND");
    });

    it("keeps the profile of a player who only hides from leaderboards", async () => {
      app = await buildApp({ config, db });
      const address = await createPlayer(app, "just_hidden");
      await db.query("update players set show_on_leaderboards = false where address = $1", [address]);
      expect((await profile(app, "just_hidden")).statusCode).toBe(200);
    });
  });

  describe("sessions", () => {
    it("purges expired sessions when a new session is created", async () => {
      const auth = authRepo(db);
      const old = await auth.createSession(addr(7));
      await db.query("update sessions set expires_at = now() - interval '1 minute' where address = $1", [addr(7)]);
      expect(await auth.findSession(old)).toBeNull();
      const before = await db.query("select token_hash from sessions where expires_at <= now()");
      expect(before.length).toBeGreaterThan(0);
      await auth.createSession(addr(8));
      const after = await db.query("select token_hash from sessions where expires_at <= now()");
      expect(after).toHaveLength(0);
    });
  });

  describe("sign-in edge cases", () => {
    it("lets exactly one of two concurrent consumes of a nonce succeed", async () => {
      const auth = authRepo(db);
      await auth.createNonce("race-nonce", addr(5), "msg", new Date(Date.now() + 60_000));
      const results = await Promise.all([auth.consumeNonce("race-nonce"), auth.consumeNonce("race-nonce")]);
      expect(results.filter((r) => r !== null)).toHaveLength(1);
    });

    it("sets Secure, HttpOnly and SameSite=Lax on the session cookie when WEB_ORIGIN is https", async () => {
      const httpsOrigin = "https://poker.example";
      const httpsConfig = loadConfig({ DATABASE_URL: "pglite:memory", WEB_ORIGIN: httpsOrigin, TELCOIN_NETWORK: "mainnet" });
      app = await buildApp({ config: httpsConfig, db });
      const account: PrivateKeyAccount = privateKeyToAccount(generatePrivateKey());
      const ch = await app.inject({
        method: "POST", url: "/api/auth/challenge", payload: { address: account.address }, headers: { origin: httpsOrigin },
      });
      const message = json(ch).data?.message as string;
      const res = await app.inject({
        method: "POST", url: "/api/auth/verify", headers: { origin: httpsOrigin },
        payload: { message, signature: await account.signMessage({ message }) },
      });
      expect(res.statusCode).toBe(200);
      const setCookie = String(res.headers["set-cookie"]);
      expect(setCookie).toMatch(/Secure/i);
      expect(setCookie).toMatch(/HttpOnly/i);
      expect(setCookie).toMatch(/SameSite=Lax/i);
    });

    it("refuses a malformed SIWE message with a 4xx and no session", async () => {
      app = await buildApp({ config, db });
      const account = privateKeyToAccount(generatePrivateKey());
      const message = "this is not a sign-in message";
      const res = await app.inject({
        method: "POST", url: "/api/auth/verify", headers: { origin: TEST_ORIGIN },
        payload: { message, signature: await account.signMessage({ message }) },
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.cookies.find((c) => c.name === "tp_session")).toBeUndefined();
    });
  });
});
