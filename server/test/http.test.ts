import type { FastifyInstance } from "fastify";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ServerConfig } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { statsRepo } from "../src/repos/stats";
import { createRng, generateHand } from "../src/stats/synthetic";
import { addr, freshDb, TEST_ORIGIN, testConfig } from "./helpers";

interface Body {
  success: boolean;
  data?: any;
  meta?: any;
  error?: { code: string; message: string };
}

describe("http api", () => {
  let db: Db;
  let config: ServerConfig;
  let app: FastifyInstance;

  beforeAll(async () => {
    db = await freshDb();
    config = testConfig();
  });
  beforeEach(async () => {
    await app?.close();
    app = await buildApp({ config, db });
  });
  afterAll(async () => {
    await app.close();
    await db.close();
  });

  const post = (url: string, payload?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url, payload: payload as object, headers: { origin: TEST_ORIGIN, ...headers } });
  const json = (res: { json: () => unknown }): Body => res.json() as Body;
  const cookieOf = (res: { cookies: { name: string; value: string }[] }): string | undefined =>
    res.cookies.find((c) => c.name === "tp_session")?.value;
  const withCookie = (token: string | undefined) => ({ cookie: `tp_session=${token ?? ""}` });

  async function signIn(account: PrivateKeyAccount, oldToken?: string) {
    const ch = json(await post("/api/auth/challenge", { address: account.address }));
    const message = ch.data.message as string;
    const signature = await account.signMessage({ message });
    const res = await post("/api/auth/verify", { message, signature }, oldToken ? withCookie(oldToken) : {});
    return { res, message, signature, token: cookieOf(res) };
  }

  it("runs the full flow: challenge, sign, verify, me, create profile", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const { res, token } = await signIn(account);
    expect(res.statusCode).toBe(200);
    expect(json(res).data).toEqual({ address: account.address, profile: null });
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toMatch(/tp_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(setCookie).toMatch(/Max-Age=43200/);
    expect(setCookie).toMatch(/Path=\//);
    expect(setCookie).not.toMatch(/Secure/i);

    const me = await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) });
    expect(json(me).data.profile).toBeNull();

    const created = await post("/api/me/profile", { username: "Flow_Tester", country: "NL" }, withCookie(token));
    expect(created.statusCode).toBe(200);
    expect(json(created).data.profile).toMatchObject({ username: "Flow_Tester", country: "NL", showOnLeaderboards: true });

    const again = await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) });
    expect(json(again).data.profile.username).toBe("Flow_Tester");

    const patched = await app.inject({
      method: "PATCH", url: "/api/me/profile", payload: { showOnLeaderboards: false },
      headers: { origin: TEST_ORIGIN, ...withCookie(token) },
    });
    expect(json(patched).data.profile).toMatchObject({ showOnLeaderboards: false, country: "NL" });
  });

  it("challenge message is the server's own", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const message = json(await post("/api/auth/challenge", { address: account.address })).data.message as string;
    expect(message).toContain("localhost:3000 wants you to sign in");
    expect(message).toContain("URI: http://localhost:3000");
    expect(message).toContain(`Chain ID: ${config.telcoin.network.chainId}`);
    expect(message).toContain("This signature costs no gas and sends no transaction.");
  });

  it("returns 401 UNAUTHENTICATED without a session", async () => {
    const res = await app.inject({ method: "GET", url: "/api/me" });
    expect(res.statusCode).toBe(401);
    expect(json(res).error?.code).toBe("UNAUTHENTICATED");
  });

  it("refuses a replayed message and signature", async () => {
    const { message, signature } = await signIn(privateKeyToAccount(generatePrivateKey()));
    const replay = await post("/api/auth/verify", { message, signature });
    expect(replay.statusCode).toBe(401);
    expect(json(replay).error?.code).toBe("NONCE_INVALID");
  });

  it("refuses a signature by another key", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const attacker = privateKeyToAccount(generatePrivateKey());
    const message = json(await post("/api/auth/challenge", { address: owner.address })).data.message as string;
    const res = await post("/api/auth/verify", { message, signature: await attacker.signMessage({ message }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).error?.code).toBe("SIGNATURE_INVALID");
  });

  it("accepts a contract wallet through the injected verifier", async () => {
    const wallet = privateKeyToAccount(generatePrivateKey());
    const signer = privateKeyToAccount(generatePrivateKey());
    const custom = await buildApp({ config, db, contractWalletVerifier: async (a) => a === wallet.address });
    try {
      const ch = await custom.inject({ method: "POST", url: "/api/auth/challenge", payload: { address: wallet.address }, headers: { origin: TEST_ORIGIN } });
      const message = (ch.json() as Body).data.message as string;
      const res = await custom.inject({
        method: "POST", url: "/api/auth/verify", headers: { origin: TEST_ORIGIN },
        payload: { message, signature: await signer.signMessage({ message }) },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await custom.close();
    }
  });

  it("refuses an expired nonce", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const message = json(await post("/api/auth/challenge", { address: account.address })).data.message as string;
    await db.query("update siwe_nonces set expires_at = now() - interval '1 minute' where address = $1", [account.address.toLowerCase()]);
    const res = await post("/api/auth/verify", { message, signature: await account.signMessage({ message }) });
    expect(json(res).error?.code).toBe("NONCE_INVALID");
  });

  it("refuses a message edited after issue", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const message = json(await post("/api/auth/challenge", { address: account.address })).data.message as string;
    const edited = message.replace("localhost:3000 wants you", "evil.example wants you");
    expect(edited).not.toBe(message);
    const res = await post("/api/auth/verify", { message: edited, signature: await account.signMessage({ message: edited }) });
    expect(res.statusCode).toBe(401);
    expect(json(res).error?.code).toBe("NONCE_INVALID");
  });

  it("rotates the session on login", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const first = await signIn(account);
    const second = await signIn(account, first.token);
    expect(second.token).toBeDefined();
    expect(second.token).not.toBe(first.token);
    const old = await app.inject({ method: "GET", url: "/api/me", headers: withCookie(first.token) });
    expect(old.statusCode).toBe(401);
    const fresh = await app.inject({ method: "GET", url: "/api/me", headers: withCookie(second.token) });
    expect(fresh.statusCode).toBe(200);
  });

  it("refuses mutating requests without or with a wrong Origin", async () => {
    const noOrigin = await app.inject({ method: "POST", url: "/api/auth/challenge", payload: { address: addr(1) } });
    expect(noOrigin.statusCode).toBe(403);
    expect(json(noOrigin).error?.code).toBe("FORBIDDEN");
    const wrong = await post("/api/auth/challenge", { address: addr(1) }, { origin: "http://evil.example" });
    expect(wrong.statusCode).toBe(403);
    const logout = await app.inject({ method: "POST", url: "/api/auth/logout", headers: { origin: "http://evil.example" } });
    expect(logout.statusCode).toBe(403);
  });

  it("validates bodies with 400 BAD_REQUEST", async () => {
    const bad = await post("/api/auth/challenge", { address: "nope" });
    expect(bad.statusCode).toBe(400);
    expect(json(bad).error?.code).toBe("BAD_REQUEST");
    const text = await app.inject({
      method: "POST", url: "/api/auth/challenge", payload: "address=x",
      headers: { origin: TEST_ORIGIN, "content-type": "text/plain" },
    });
    expect(text.statusCode).toBeGreaterThanOrEqual(400);
    expect(json(text).error?.code).toBe("BAD_REQUEST");
  });

  it("maps profile errors to their codes", async () => {
    const a = (await signIn(privateKeyToAccount(generatePrivateKey()))).token;
    const b = (await signIn(privateKeyToAccount(generatePrivateKey()))).token;
    expect(json(await post("/api/me/profile", { username: "x", country: "US" }, withCookie(a))).error?.code).toBe("USERNAME_INVALID");
    expect(json(await post("/api/me/profile", { username: "Err_Check", country: "XX" }, withCookie(a))).error?.code).toBe("COUNTRY_INVALID");
    expect((await post("/api/me/profile", { username: "Err_Check", country: "US" }, withCookie(a))).statusCode).toBe(200);
    const taken = await post("/api/me/profile", { username: "err_check", country: "US" }, withCookie(b));
    expect(taken.statusCode).toBe(409);
    expect(json(taken).error?.code).toBe("USERNAME_TAKEN");
    const exists = await post("/api/me/profile", { username: "Other_Name", country: "US" }, withCookie(a));
    expect(exists.statusCode).toBe(409);
    expect(json(exists).error?.code).toBe("PROFILE_EXISTS");
    const noSession = await post("/api/me/profile", { username: "Other_Name", country: "US" });
    expect(noSession.statusCode).toBe(401);
  });

  const patchProfile = (token: string | undefined, payload: object) =>
    app.inject({ method: "PATCH", url: "/api/me/profile", payload, headers: { origin: TEST_ORIGIN, ...withCookie(token) } });

  it("stores a chosen portrait, shows it, keeps it on other patches and clears it on null", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    const created = await post("/api/me/profile", { username: "Painter", country: "NL" }, withCookie(token));
    expect(json(created).data.profile.portrait).toBeNull();
    const me = async () => json(await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) })).data.profile;
    const publicPortrait = async () => json(await app.inject({ method: "GET", url: "/api/players/painter" })).data.player.portrait;

    const set = await patchProfile(token, { portrait: "3.0.5.2.9.1" });
    expect(set.statusCode).toBe(200);
    expect(json(set).data.profile.portrait).toBe("3.0.5.2.9.1");
    expect((await me()).portrait).toBe("3.0.5.2.9.1");
    expect(await publicPortrait()).toBe("3.0.5.2.9.1");

    const other = await patchProfile(token, { country: "DE" });
    expect(json(other).data.profile).toMatchObject({ country: "DE", portrait: "3.0.5.2.9.1" });

    const cleared = await patchProfile(token, { portrait: null });
    expect(json(cleared).data.profile).toMatchObject({ country: "DE", portrait: null });
    expect(await publicPortrait()).toBeNull();
  });

  it("refuses an invalid portrait code and changes nothing", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    await post("/api/me/profile", { username: "Bad_Code", country: "NL" }, withCookie(token));
    await patchProfile(token, { portrait: "1.1.1.1.1.1" });
    for (const portrait of ["99.0.0.0.0.0", "abc", "13.12.8.6.9.6.10", 7]) {
      const res = await patchProfile(token, { portrait, country: "DE" });
      expect(res.statusCode).toBe(400);
      expect(json(res).error?.code).toBe("BAD_REQUEST");
    }
    const me = json(await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) })).data.profile;
    expect(me).toMatchObject({ country: "NL", portrait: "1.1.1.1.1.1" });
  });

  it("limits profile patches to 30 a minute with an envelope 429", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    await post("/api/me/profile", { username: "Patch_Limit", country: "NL" }, withCookie(token));
    for (let i = 0; i < 30; i++) expect((await patchProfile(token, { showOnLeaderboards: false })).statusCode).toBe(200);
    const res = await patchProfile(token, { showOnLeaderboards: false });
    expect(res.statusCode).toBe(429);
    expect(json(res)).toMatchObject({ success: false, error: { code: "RATE_LIMITED" } });
  });

  it("refuses a profile patch without a session or from a foreign origin", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    await post("/api/me/profile", { username: "Guarded", country: "NL" }, withCookie(token));

    const noSession = await patchProfile(undefined, { country: "DE" });
    expect(noSession.statusCode).toBe(401);
    expect(json(noSession).error?.code).toBe("UNAUTHENTICATED");

    const foreign = await app.inject({
      method: "PATCH", url: "/api/me/profile", payload: { country: "DE" },
      headers: { origin: "http://evil.example", ...withCookie(token) },
    });
    expect(foreign.statusCode).toBe(403);
    expect(json(foreign).error?.code).toBe("FORBIDDEN");

    const me = json(await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) })).data.profile;
    expect(me.country).toBe("NL");
  });

  it("ignores an unknown field of a profile patch, so a username stays", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    await post("/api/me/profile", { username: "Fixed_Name", country: "NL" }, withCookie(token));
    const res = await patchProfile(token, { username: "New_Name" });
    expect(res.statusCode).toBe(200);
    expect(json(res).data.profile.username).toBe("Fixed_Name");
    const me = json(await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) })).data.profile;
    expect(me.username).toBe("Fixed_Name");
  });

  it("logout invalidates the session and clears the cookie", async () => {
    const { token } = await signIn(privateKeyToAccount(generatePrivateKey()));
    const out = await post("/api/auth/logout", undefined, withCookie(token));
    expect(out.statusCode).toBe(200);
    expect(json(out)).toEqual({ success: true, data: {} });
    expect(String(out.headers["set-cookie"])).toMatch(/tp_session=;/);
    const me = await app.inject({ method: "GET", url: "/api/me", headers: withCookie(token) });
    expect(me.statusCode).toBe(401);
  });

  it("reports username availability", async () => {
    const t = (await signIn(privateKeyToAccount(generatePrivateKey()))).token;
    await post("/api/me/profile", { username: "Taken_Name", country: "US" }, withCookie(t));
    const check = async (name: string) => json(await app.inject({ method: "GET", url: `/api/usernames/${name}` })).data;
    expect(await check("taken_NAME")).toEqual({ available: false, reason: "taken" });
    expect(await check("telcoin_fan")).toEqual({ available: false, reason: "reserved" });
    expect(await check("a")).toEqual({ available: false, reason: "invalid" });
    expect(await check("Free_Name")).toEqual({ available: true });
  });

  it("serves public profiles and leaderboards without any address", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const { token } = await signIn(account);
    await post("/api/me/profile", { username: "Public_Pat", country: "CA" }, withCookie(token));
    const stats = statsRepo(db, new Set());
    const rng = createRng(5);
    for (let i = 0; i < 3; i++) {
      await stats.ingestHand(
        generateHand(rng, { handId: `http-${i}`, tableId: "t", endedAt: new Date(), bigBlindWei: 10n ** 18n, players: [account.address.toLowerCase() as `0x${string}`, addr(900)] }),
        "seed",
      );
    }
    const prof = await app.inject({ method: "GET", url: "/api/players/public_pat?period=7d" });
    expect(prof.statusCode).toBe(200);
    expect(json(prof).data.player).toMatchObject({ username: "Public_Pat", country: "CA" });
    expect(json(prof).data.stats.hands).toBe(3);
    expect(json(prof).meta.sampleData).toBe(true);
    expect(prof.body.toLowerCase()).not.toContain(account.address.toLowerCase());
    expect(prof.body).not.toMatch(/0x[0-9a-fA-F]{40}/);

    const board = await app.inject({ method: "GET", url: "/api/leaderboard?metric=hands&period=all&limit=5" });
    expect(board.statusCode).toBe(200);
    expect(json(board).meta).toEqual({ metric: "hands", period: "all", limit: 5, total: 1, sampleData: true, since: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    expect(json(board).data[0]).toMatchObject({ rank: 1, username: "Public_Pat", hands: 3 });
    expect(board.body).not.toMatch(/0x[0-9a-fA-F]{40}/);

    const missing = await app.inject({ method: "GET", url: "/api/players/nobody_known" });
    expect(missing.statusCode).toBe(404);
    expect(json(missing).error?.code).toBe("NOT_FOUND");
  });

  it("marks only a seeded player's profile as sample data, and the leaderboard still", async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const { token } = await signIn(account);
    await post("/api/me/profile", { username: "Real_Rita", country: "CA" }, withCookie(token));
    const stats = statsRepo(db, new Set());
    const rng = createRng(6);
    const hand = (handId: string, players: `0x${string}`[]) =>
      generateHand(rng, { handId, tableId: "t", endedAt: new Date(), bigBlindWei: 10n ** 18n, players });
    await stats.ingestHand(hand("real-http", [account.address.toLowerCase() as `0x${string}`, addr(901)]), "chain");
    await stats.ingestHand(hand("seed-http", [addr(902), addr(903)]), "seed");

    const prof = await app.inject({ method: "GET", url: "/api/players/real_rita" });
    expect(json(prof).data.stats.hands).toBe(1);
    expect(json(prof).meta.sampleData).toBe(false);
    const board = await app.inject({ method: "GET", url: "/api/leaderboard?metric=hands&period=all" });
    expect(json(board).meta.sampleData).toBe(true);
  });

  it("refuses a leaderboard limit above 100 and bad enums", async () => {
    const big = await app.inject({ method: "GET", url: "/api/leaderboard?limit=101" });
    expect(big.statusCode).toBe(400);
    expect(json(big).error?.code).toBe("BAD_REQUEST");
    expect((await app.inject({ method: "GET", url: "/api/leaderboard?metric=bogus" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/api/leaderboard?limit=100" })).statusCode).toBe(200);
  });

  it("rate limits challenges to 10 a minute with an envelope 429", async () => {
    const address = privateKeyToAccount(generatePrivateKey()).address;
    for (let i = 0; i < 10; i++) expect((await post("/api/auth/challenge", { address })).statusCode).toBe(200);
    const res = await post("/api/auth/challenge", { address });
    expect(res.statusCode).toBe(429);
    expect(json(res)).toMatchObject({ success: false, error: { code: "RATE_LIMITED" } });
  });
});
