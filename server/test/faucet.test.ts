// The test-TEL claim: routes, caps, failures and the /readyz report, against a fake faucet wallet.
import type { ApiResponse, FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { getAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../src/config";
import type { Db } from "../src/db/types";
import { FaucetService } from "../src/faucet/service";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { faucetRepo } from "../src/repos/faucet";
import { FakeWallet, type FakeTransfer } from "./faucetFake";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const KEY = generatePrivateKey();
const FAUCET_ADDRESS = privateKeyToAccount(KEY).address;
const CLAIM = 5_000_000_000_000_000n;
const GAS = 1_000n;
const SSR = "s".repeat(40);
const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "adiri", SSR_SHARED_SECRET: SSR };
const on = { ...base, FAUCET_PRIVATE_KEY: KEY };

const newWallet = (): FakeWallet => new FakeWallet(FAUCET_ADDRESS, CLAIM * 100n, GAS);

describe("test-TEL claim", () => {
  let db: Db;
  let wallet: FakeWallet;
  let now: Date;
  let app: FastifyInstance | undefined;
  let storeFails: boolean;

  /** The database, except that noting a signed transfer can be made to fail. */
  const flaky = (): Db => ({
    query: <T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> =>
      storeFails && sql.startsWith("update faucet_claims set nonce") ? Promise.reject(new Error("db down")) : db.query<T>(sql, params),
    exec: (sql) => db.exec(sql),
    transaction: (fn) => db.transaction(fn),
    close: () => db.close(),
  });

  beforeEach(async () => {
    db = await freshDb();
    wallet = newWallet();
    storeFails = false;
    now = new Date("2026-12-22T23:00:00Z");
    wallet.clock = () => now.getTime();
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    await db.close();
  });

  async function build(env: Record<string, string> = on): Promise<FastifyInstance> {
    app = await buildApp({ config: loadConfig(env), db: flaky(), faucetWallet: wallet, now: () => now });
    return app;
  }

  const session = async (address: string): Promise<string> => `tp_session=${await authRepo(db).createSession(address)}`;

  async function claim(instance: FastifyInstance, cookie: string | null, ip = "203.0.113.1", payload?: Record<string, string>) {
    const res = await instance.inject({
      method: "POST",
      url: "/api/faucet/claim",
      headers: { origin: TEST_ORIGIN, "x-tp-ssr-secret": SSR, "x-tp-client-ip": ip, ...(cookie ? { cookie } : {}) },
      ...(payload ? { payload } : {}),
    });
    const body = res.json() as ApiResponse<FaucetClaimView>;
    return { status: res.statusCode, code: body.success ? null : body.error.code, message: body.success ? null : body.error.message, data: body.success ? body.data : null };
  }

  async function view(instance: FastifyInstance, cookie?: string, ip = "203.0.113.99"): Promise<FaucetView> {
    const res = await instance.inject({ method: "GET", url: "/api/faucet", headers: { "x-tp-ssr-secret": SSR, "x-tp-client-ip": ip, ...(cookie ? { cookie } : {}) } });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: FaucetView }).data;
  }

  const recorded = async (): Promise<bigint> => {
    const rows = await db.query<{ amount_wei: string }>("select amount_wei::text as amount_wei from faucet_claims where failed_at is null");
    return rows.reduce((sum, r) => sum + BigInt(r.amount_wei), 0n);
  };

  describe("faucet off", () => {
    it("says so on GET", async () => {
      expect(await view(await build(base))).toEqual({ enabled: false, amountWei: "0", available: false, claim: null });
    });

    it("refuses a claim with 404", async () => {
      const instance = await build(base);
      expect(await claim(instance, await session(addr(1)))).toMatchObject({ status: 404, code: "FAUCET_OFF" });
      expect(wallet.sent).toEqual([]);
    });
  });

  it("needs a session to claim, and shows no claim when signed out", async () => {
    const instance = await build();
    expect(await claim(instance, null)).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(wallet.sent).toEqual([]);
    expect(await view(instance)).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: true, claim: null });
  });

  it("tells a network that has used its claims before anyone presses the button, until the UTC day ends", async () => {
    const instance = await build({ ...on, FAUCET_IP_DAILY_CLAIMS: "1" });
    const [first, second] = [await session(addr(1)), await session(addr(2))];
    const ip = "203.0.113.1";
    expect((await view(instance, second, ip)).available).toBe(true);
    expect((await claim(instance, first, ip)).status).toBe(200);
    expect(await view(instance, second, ip)).toMatchObject({ available: false, networkLimited: true, claim: null });
    expect(await claim(instance, second, ip)).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    // Another network is not limited, and the account that claimed sees its claim, not the limit.
    expect(await view(instance, second, "203.0.113.2")).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: true, claim: null });
    const own = await view(instance, first, ip);
    expect(own.claim).not.toBeNull();
    expect(own.networkLimited).toBeUndefined();
    now = new Date("2026-12-23T00:00:00Z");
    expect((await view(instance, second, ip)).available).toBe(true);
    expect((await claim(instance, second, ip)).status).toBe(200);
  });

  it("sends the amount once, to the session's address only", async () => {
    const instance = await build();
    const cookie = await session(addr(1));
    const first = await claim(instance, cookie, undefined, { address: addr(9), to: addr(9) });
    expect(first.status).toBe(200);
    expect(wallet.sent.map((s) => [s.to.toLowerCase(), s.value])).toEqual([[addr(1), CLAIM]]);
    expect(first.data).toEqual({ amountWei: CLAIM.toString(), txHash: wallet.sent[0]?.hash, claimedAt: now.toISOString() });
    expect((await view(instance, cookie)).claim).toEqual(first.data);
    expect((await view(instance, await session(addr(2)))).claim).toBeNull();

    expect(await claim(instance, cookie, "203.0.113.2")).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    expect(wallet.sent).toHaveLength(1);
  });

  it("sends once for two simultaneous claims by one account", async () => {
    const instance = await build();
    const cookie = await session(addr(1));
    const both = await Promise.all([claim(instance, cookie), claim(instance, cookie)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(wallet.sent).toHaveLength(1);
  });

  // The page adds its own line about the public faucet, so the server's sentence does not name it a second time.
  const failed = { status: 409, code: "FAUCET_CLAIMED", message: "The transfer of test TEL to this wallet failed and will not be tried again." };

  it("gives a recipient whose transfer reverts one attempt, counted in the caps", async () => {
    const instance = await build({ ...on, FAUCET_DAILY_CLAIMS: "2", FAUCET_IP_DAILY_CLAIMS: "1" });
    const cookie = await session(addr(1));
    wallet.reverting.add(addr(1));
    expect(await claim(instance, cookie)).toMatchObject(failed);
    for (const age of [0, 10 * 120_000]) {
      now = new Date(now.getTime() + age);
      expect(await claim(instance, cookie)).toMatchObject(failed);
      expect((await view(instance, cookie)).claim).toBeNull();
    }
    expect(wallet.sent).toHaveLength(1);
    expect(await claim(instance, await session(addr(2)))).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect((await claim(instance, await session(addr(3)), "203.0.113.3")).status).toBe(200);
    expect(await claim(instance, await session(addr(4)), "203.0.113.4")).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
  });

  // `available` stays what the caps and the balance say: a page that does not know `failed` would read false as "out for today".
  it("says that an account's only claim failed, and leaves `available` to the caps and the balance", async () => {
    const instance = await build({ ...on, FAUCET_DAILY_CLAIMS: "1", FAUCET_IP_DAILY_CLAIMS: "1" });
    const cookie = await session(addr(1));
    wallet.reverting.add(addr(1));
    expect(await claim(instance, cookie)).toMatchObject(failed);
    const spent = (available: boolean) => ({ enabled: true, amountWei: CLAIM.toString(), available, claim: null, failed: true });
    // The day's claims are used up here, for this network and for all.
    expect(await view(instance, cookie, "203.0.113.1")).toEqual(spent(false));
    now = new Date("2026-12-23T00:00:00Z");
    expect(await view(instance, cookie)).toEqual(spent(true));
    wallet.funds = 0n;
    expect(await view(instance, cookie)).toEqual(spent(false));
    // Nobody else is told of it.
    expect(await view(instance)).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: false, claim: null });
  });

  it("marks no failure for a claim that is confirmed, or for a day whose claims are used up", async () => {
    const instance = await build({ ...on, FAUCET_DAILY_CLAIMS: "1" });
    const cookie = await session(addr(1));
    const first = await claim(instance, cookie);
    expect(await view(instance, cookie)).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: false, claim: first.data });
    expect(await view(instance, await session(addr(2)))).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: false, claim: null });
  });

  const TIMEOUT_MS = 120_000;
  const later = (ms: number): void => {
    now = new Date(now.getTime() + ms);
  };
  const rows = () => db.query<{ tx_hash: string | null; confirmed_at: unknown }>("select tx_hash, confirmed_at from faucet_claims");

  const pending = { status: 409, code: "FAUCET_PENDING" };

  /** A claim whose transfer was accepted by the node and got no receipt in time. */
  async function timedOut(): Promise<{ instance: FastifyInstance; cookie: string; hash: Hex }> {
    const instance = await build();
    const cookie = await session(addr(1));
    wallet.outcome = "timeout";
    expect(await claim(instance, cookie)).toMatchObject(pending);
    wallet.outcome = "success";
    return { instance, cookie, hash: wallet.sent[0]?.hash as Hex };
  }

  describe("a transfer without a receipt", () => {
    it("keeps the row with its hash, unconfirmed, and shows no claim", async () => {
      const { instance, cookie, hash } = await timedOut();
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      expect(await view(instance, cookie)).toEqual({ enabled: true, amountWei: CLAIM.toString(), available: true, claim: null });
    });

    it("answers with the claim once it has landed, and sends nothing again", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.mine(hash);
      later(10 * TIMEOUT_MS);
      const again = await claim(instance, cookie);
      expect(again).toMatchObject({ status: 200, data: { txHash: hash, amountWei: CLAIM.toString() } });
      expect((await view(instance, cookie)).claim).toEqual(again.data);
      expect(await claim(instance, cookie)).toMatchObject({ status: 409 });
      expect(wallet.sent).toHaveLength(1);
      expect(wallet.left).toBe(await recorded());
    });

    it.each([1_000, TIMEOUT_MS + 1_000, 2 * TIMEOUT_MS])("is still in progress after %i ms", async (age) => {
      const { instance, cookie } = await timedOut();
      later(age);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect(wallet.transfers()).toBe(1);
    });

    it("is never paid a second time, however long it stays unmined", async () => {
      const { instance, cookie, hash } = await timedOut();
      for (const age of [2 * TIMEOUT_MS + 1, 10 * TIMEOUT_MS, 24 * 3_600_000]) {
        later(age);
        expect(await claim(instance, cookie)).toMatchObject(pending);
        expect((await view(instance, cookie)).claim).toBeNull();
      }
      expect(wallet.transfers()).toBe(1);
      wallet.mine(hash);
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.transfers()).toBe(1);
      expect(wallet.received(addr(1))).toBe(CLAIM);
    });

    it("is confirmed by looking at the faucet with the account's session", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.mine(hash);
      expect((await view(instance, cookie)).claim).toMatchObject({ txHash: hash });
      expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    });

    it("is not taken for replaced when it is mined between the two chain reads", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.afterNextRead = () => wallet.mine(hash);
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.sent).toHaveLength(1);
    });

    it("is released once another transfer used its nonce, and the next claim sends once", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.drop(hash);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect((await claim(instance, await session(addr(2)), "203.0.113.2")).status).toBe(200);
      expect(wallet.sent.map((s) => s.nonce)).toEqual([0, 0]);
      // The first sight of a used nonce only notes it; the second, a timeout later, releases.
      for (const age of [0, TIMEOUT_MS - 1]) {
        later(age);
        expect(await claim(instance, cookie)).toMatchObject(pending);
        expect((await rows()).map((r) => r.tx_hash)).toContain(hash);
      }
      later(1);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.transfers(addr(1))).toBe(2);
      expect(wallet.received(addr(1))).toBe(CLAIM);
      expect(wallet.left).toBe(await recorded());
    });

    it.each(["claim", "view"])("is marked failed by a reverted receipt seen by a %s, and nothing is sent again", async (ask) => {
      const { instance, cookie, hash } = await timedOut();
      wallet.mine(hash, "reverted");
      // The look that finds the revert already says that the claim failed.
      if (ask === "view") expect(await view(instance, cookie)).toMatchObject({ claim: null, available: true, failed: true });
      expect(await claim(instance, cookie)).toMatchObject(failed);
      later(10 * TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(failed);
      expect(wallet.sent).toHaveLength(1);
    });

    it("forgets a used nonce once a read shows it unused: only two sightings in a row release", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.receiptLagMs = 100 * TIMEOUT_MS;
      wallet.mine(hash);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.staleCount = 0;
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.staleCount = null;
      later(TIMEOUT_MS + 1);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      wallet.receiptLagMs = 0;
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.transfers()).toBe(1);
      expect(wallet.received(addr(1))).toBe(CLAIM);
    });

    it.each(["claim", "view"])("is confirmed, not released, when the receipt read lags the count (%s)", async (ask) => {
      const { instance, cookie, hash } = await timedOut();
      wallet.receiptLagMs = TIMEOUT_MS - 1;
      wallet.mine(hash);
      for (const age of [0, TIMEOUT_MS - 2]) {
        later(age);
        if (ask === "claim") expect(await claim(instance, cookie)).toMatchObject(pending);
        else expect((await view(instance, cookie)).claim).toBeNull();
      }
      later(1);
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.transfers()).toBe(1);
      expect(wallet.received(addr(1))).toBe(CLAIM);
    });

    it("is kept while the receipt cannot be read", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.receiptReadFails = true;
      later(10 * TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      expect(wallet.sent).toHaveLength(1);
    });

    it("counts towards the daily caps", async () => {
      const { instance } = await timedOut();
      await instance.close();
      const capped = await build({ ...on, FAUCET_DAILY_CLAIMS: "1" });
      expect(await claim(capped, await session(addr(2)), "203.0.113.2")).toMatchObject({ status: 503 });
      expect((await view(capped)).available).toBe(false);
    });
  });

  describe("a broadcast that fails", () => {
    it("keeps the row when the node had accepted the transfer, and pays once", async () => {
      const instance = await build();
      const cookie = await session(addr(1));
      wallet.broadcastMode = "lost";
      expect(await claim(instance, cookie)).toMatchObject(pending);
      const hash = wallet.sent[0]?.hash as Hex;
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      wallet.broadcastMode = "accepted";
      later(10 * TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.mine(hash);
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.transfers()).toBe(1);
      expect(wallet.received(addr(1))).toBe(CLAIM);
    });

    it("keeps the row when the node did not accept it, until another transfer uses the nonce", async () => {
      const instance = await build();
      const cookie = await session(addr(1));
      wallet.broadcastMode = "rejected";
      expect(await claim(instance, cookie)).toMatchObject(pending);
      later(10 * TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect(wallet.transfers()).toBe(1);
      wallet.broadcastMode = "accepted";
      expect((await claim(instance, await session(addr(2)), "203.0.113.2")).status).toBe(200);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      later(TIMEOUT_MS);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.received(addr(1))).toBe(CLAIM);
      expect(wallet.left).toBe(await recorded());
    });
  });

  describe("a transfer the node does not have", () => {
    it.each(["claim", "view"])("is broadcast again, the same one, on the next %s after the interval, and pays once", async (ask) => {
      const { instance, cookie, hash } = await timedOut();
      wallet.drop(hash);
      later(TIMEOUT_MS);
      if (ask === "claim") expect(await claim(instance, cookie)).toMatchObject(pending);
      else expect((await view(instance, cookie)).claim).toBeNull();
      expect(wallet.sent.map((s) => s.hash)).toEqual([hash, hash]);
      wallet.mine(hash);
      expect(await claim(instance, cookie)).toMatchObject({ status: 200, data: { txHash: hash } });
      expect(wallet.transfers()).toBe(1);
      expect(wallet.received(addr(1))).toBe(CLAIM);
      expect(wallet.left).toBe(await recorded());
    });

    it("is recovered without another account when the node had rejected it", async () => {
      const instance = await build();
      const cookie = await session(addr(1));
      wallet.broadcastMode = "rejected";
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.broadcastMode = "accepted";
      later(TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.mine(wallet.sent[0]?.hash as Hex);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.received(addr(1))).toBe(CLAIM);
    });

    it.each(["rejected", "lost"] as const)("changes nothing when the rebroadcast fails as %s", async (mode) => {
      const { instance, cookie, hash } = await timedOut();
      wallet.drop(hash);
      wallet.broadcastMode = mode;
      later(TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect(wallet.sent).toHaveLength(2);
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      expect((await view(instance, cookie)).claim).toBeNull();
    });

    it("is broadcast at most once per receipt timeout", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.drop(hash);
      wallet.broadcastMode = "rejected";
      const asks = async (): Promise<number> => {
        await claim(instance, cookie);
        await view(instance, cookie);
        return wallet.sent.length;
      };
      later(TIMEOUT_MS - 1);
      expect(await asks()).toBe(1);
      later(1);
      expect(await asks()).toBe(2);
      later(TIMEOUT_MS - 1);
      expect(await asks()).toBe(2);
      later(1);
      expect(await asks()).toBe(3);
    });
  });

  describe("before the broadcast", () => {
    it.each(["signing", "storing the nonce and hash"])("sends nothing and keeps no row when %s fails", async (step) => {
      const instance = await build();
      const cookie = await session(addr(1));
      if (step === "signing") wallet.prepareFails = true;
      else storeFails = true;
      expect(await claim(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
      expect(wallet.sent).toEqual([]);
      expect(await rows()).toEqual([]);
      wallet.prepareFails = false;
      storeFails = false;
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.sent).toHaveLength(1);
    });

    it("sends nothing when the reservation was released while the transfer was being signed", async () => {
      const instance = await build();
      const cookie = await session(addr(1));
      wallet.onPrepare = async () => {
        later(TIMEOUT_MS + 1);
        await view(instance, cookie);
      };
      expect(await claim(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
      expect(wallet.sent).toEqual([]);
      expect(await rows()).toEqual([]);
    });
  });

  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("pays no account twice through a random mix of failures (seed %i)", async (seed) => {
    let state = seed;
    const pick = (n: number): number => {
      state = (state * 48_271) % 2_147_483_647;
      return state % n;
    };
    const one = <T>(values: readonly T[]): T => values[pick(values.length)] as T;
    const service = new FaucetService({
      repo: faucetRepo(flaky()),
      wallet,
      claimWei: CLAIM,
      dailyClaims: 1_000,
      ipDailyClaims: 1_000,
      receiptTimeoutMs: TIMEOUT_MS,
      log: { error: () => undefined, debug: () => undefined },
      now: () => now,
    });
    const accounts = [1, 2, 3, 4, 5, 6].map((i) => getAddress(addr(i)));
    const claimOne = (): Promise<unknown> => service.claim(one(accounts), "client").catch(() => undefined);
    for (let step = 0; step < 120; step++) {
      wallet.broadcastMode = one(["accepted", "accepted", "lost", "rejected"] as const);
      wallet.outcome = one(["success", "timeout", "timeout", "reverted"] as const);
      storeFails = pick(10) === 0;
      wallet.receiptReadFails = pick(10) === 0;
      wallet.receiptLagMs = one([0, 0, 1_000, TIMEOUT_MS - 1]);
      const move = pick(6);
      const pooled = wallet.pooled();
      if (move === 0) await claimOne();
      else if (move === 1) await Promise.all([claimOne(), claimOne(), service.view(one(accounts))]);
      else if (move === 2) await service.view(one(accounts));
      else if (move === 3 && wallet.nextToMine()) wallet.mine((wallet.nextToMine() as FakeTransfer).hash, one(["success", "success", "reverted"] as const));
      else if (move === 4 && pooled.length > 0) wallet.drop(one(pooled).hash);
      else later(one([1_000, TIMEOUT_MS + 1, 10 * TIMEOUT_MS]));
      for (const account of accounts) expect(wallet.received(account) <= CLAIM, `step ${step}`).toBe(true);
    }
    Object.assign(wallet, { broadcastMode: "accepted", outcome: "success", receiptReadFails: false, receiptLagMs: 0 });
    storeFails = false;
    later(10 * TIMEOUT_MS);
    // The chain catches up. Each round a newcomer claims, so a nonce that a lost transfer left unused gets used.
    for (let round = 0; round < 12; round++) {
      later(TIMEOUT_MS);
      for (const account of [getAddress(addr(100 + round)), ...accounts]) {
        await service.claim(account, "client").catch(() => undefined);
        for (let next = wallet.nextToMine(); next; next = wallet.nextToMine()) wallet.mine(next.hash);
      }
    }
    // Every account ends paid once, or failed by a revert with nothing received and nothing more to send.
    for (const account of accounts) {
      if ((await service.view(account)).claim === null) {
        await expect(service.claim(account, "client"), account).rejects.toMatchObject({ code: "FAUCET_CLAIMED" });
        expect(wallet.received(account), account).toBe(0n);
      } else expect(wallet.received(account), account).toBe(CLAIM);
    }
    expect(wallet.left > 0n).toBe(true);
    expect(wallet.sent.length, "the mix had rebroadcasts").toBeGreaterThan(wallet.transfers());
  });

  describe("an account that received less than the current amount", () => {
    const FULL = 1_000_000_000_000_000_000n;
    const OWED = FULL - CLAIM;

    const history = () =>
      db.query<{ address: string; amount_wei: string; tx_hash: string }>(
        "select address, amount_wei::text as amount_wei, tx_hash from faucet_claims_settled order by created_at",
      );
    const values = () => wallet.sent.map((s) => s.value);

    async function rebuild(claimWei: bigint, env: Record<string, string> = {}): Promise<FastifyInstance> {
      await app?.close();
      return build({ ...on, ...env, FAUCET_CLAIM_WEI: claimWei.toString() });
    }

    /** Account 1 is confirmed at 0.005 TEL, then the amount is raised to 1 TEL. */
    async function raised(env: Record<string, string> = {}): Promise<{ instance: FastifyInstance; cookie: string; first: FaucetClaimView }> {
      wallet.funds = FULL * 10n;
      const cookie = await session(addr(1));
      const first = (await claim(await rebuild(CLAIM, env), cookie)).data as FaucetClaimView;
      return { instance: await rebuild(FULL, env), cookie, first };
    }

    it("claims exactly the difference, once", async () => {
      const { instance, cookie, first } = await raised();
      expect(await view(instance, cookie)).toEqual({ enabled: true, amountWei: "995000000000000000", available: true, claim: null });
      expect((await view(instance)).amountWei).toBe(FULL.toString());
      expect((await view(instance, await session(addr(2)))).amountWei).toBe(FULL.toString());

      const second = await claim(instance, cookie);
      expect(second).toMatchObject({ status: 200, data: { amountWei: "995000000000000000" } });
      expect(values()).toEqual([5_000_000_000_000_000n, 995_000_000_000_000_000n]);
      expect(wallet.received(addr(1))).toBe(FULL);
      // The transfer's hash and time, and everything the account received.
      expect(await view(instance, cookie)).toMatchObject({ amountWei: FULL.toString(), claim: { ...second.data, amountWei: FULL.toString() } });
      expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
      expect(wallet.sent).toHaveLength(2);
      expect(await history()).toEqual([{ address: addr(1), amount_wei: CLAIM.toString(), tx_hash: first.txHash }]);
    });

    it("adds up every earlier transfer across two raises", async () => {
      const B = FULL / 10n;
      const { cookie } = await raised();
      for (const amount of [B, FULL]) expect((await claim(await rebuild(amount), cookie)).status).toBe(200);
      expect(values()).toEqual([5_000_000_000_000_000n, 95_000_000_000_000_000n, 900_000_000_000_000_000n]);
      expect(wallet.received(addr(1))).toBe(FULL);
      expect(await history()).toHaveLength(2);
      const instance = await rebuild(FULL);
      expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
      expect((await view(instance, cookie)).claim).toMatchObject({ amountWei: FULL.toString(), txHash: wallet.sent[2]?.hash });
      expect(wallet.sent).toHaveLength(3);
    });

    it("shows the difference while the top-up is in flight", async () => {
      const { instance, cookie } = await raised();
      wallet.outcome = "timeout";
      expect(await claim(instance, cookie)).toMatchObject(pending);
      expect(await view(instance, cookie)).toMatchObject({ amountWei: OWED.toString(), claim: null });
    });

    it("sends the difference once for two simultaneous claims", async () => {
      const { instance, cookie } = await raised();
      const both = await Promise.all([claim(instance, cookie), claim(instance, cookie)]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(values()).toEqual([CLAIM, OWED]);
      expect(wallet.received(addr(1))).toBe(FULL);
    });

    it("asks for the same difference again after the top-up is released, never the full amount", async () => {
      const { instance, cookie, first } = await raised();
      wallet.outcome = "timeout";
      expect(await claim(instance, cookie)).toMatchObject(pending);
      wallet.outcome = "success";
      wallet.drop(wallet.sent[1]?.hash as Hex);
      expect((await claim(instance, await session(addr(2)), "203.0.113.2")).status).toBe(200);
      expect(await claim(instance, cookie)).toMatchObject(pending);
      later(TIMEOUT_MS);
      expect(await view(instance, cookie)).toMatchObject({ amountWei: OWED.toString(), claim: null });
      expect((await history()).map((r) => r.tx_hash)).toEqual([first.txHash]);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.sent.filter((s) => s.to.toLowerCase() === addr(1)).map((s) => s.value)).toEqual([CLAIM, OWED, OWED]);
      expect(wallet.received(addr(1))).toBe(FULL);
      expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    });

    it("keeps a reverted top-up as final", async () => {
      const { instance, cookie, first } = await raised();
      wallet.outcome = "reverted";
      expect(await claim(instance, cookie)).toMatchObject(failed);
      wallet.outcome = "success";
      later(10 * TIMEOUT_MS);
      expect(await claim(instance, cookie)).toMatchObject(failed);
      // Nothing is offered, as the claim would be refused: the view shows what the account did receive.
      expect(await view(instance, cookie)).toMatchObject({ amountWei: "0", claim: first });
      expect(values()).toEqual([CLAIM, OWED]);
      expect(await history()).toHaveLength(1);
    });

    it("counts the top-up and the row it set aside in the network's cap", async () => {
      const { instance, cookie } = await raised({ FAUCET_IP_DAILY_CLAIMS: "3" });
      expect((await claim(instance, cookie)).status).toBe(200);
      expect((await claim(instance, await session(addr(2)))).status).toBe(200);
      expect(await claim(instance, await session(addr(3)))).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    });

    it("counts the top-up and the row it set aside in the cap for all accounts", async () => {
      const { instance, cookie } = await raised({ FAUCET_DAILY_CLAIMS: "2" });
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(await claim(instance, await session(addr(2)), "203.0.113.2")).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    });

    it("changes nothing when the top-up is refused by a cap", async () => {
      const { instance, cookie, first } = await raised({ FAUCET_IP_DAILY_CLAIMS: "1" });
      // The page is told before the button is pressed, with the difference as the amount; another network is not limited.
      expect(await view(instance, cookie, "203.0.113.1")).toMatchObject({ available: false, networkLimited: true, claim: null, amountWei: OWED.toString() });
      expect(await view(instance, cookie, "203.0.113.2")).toEqual({ enabled: true, amountWei: OWED.toString(), available: true, claim: null });
      expect(await claim(instance, cookie)).toMatchObject({ status: 429, code: "RATE_LIMITED" });
      expect(await history()).toEqual([]);
      expect(await rows()).toMatchObject([{ tx_hash: first.txHash }]);
    });

    it("says it is available when the faucet holds the difference and its gas", async () => {
      const { instance, cookie } = await raised();
      wallet.funds = OWED + GAS;
      expect((await view(instance)).available).toBe(false);
      expect((await view(instance, cookie)).available).toBe(true);
      expect((await claim(instance, cookie)).status).toBe(200);
    });

    it("refuses an account once the amount is lowered to or below what it received", async () => {
      const { instance, cookie } = await raised();
      const second = await claim(instance, cookie);
      for (const amount of [FULL, OWED, CLAIM / 2n]) {
        const lowered = await rebuild(amount);
        expect(await claim(lowered, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
        expect(await view(lowered, cookie)).toMatchObject({ amountWei: amount.toString(), claim: { ...second.data, amountWei: FULL.toString() } });
      }
      expect(wallet.sent).toHaveLength(2);
    });

    it("shows the set-aside transfer when the top-up was released and the amount then lowered", async () => {
      const { instance, cookie, first } = await raised();
      wallet.prepareFails = true;
      expect(await claim(instance, cookie)).toMatchObject({ status: 503 });
      wallet.prepareFails = false;
      expect(await rows()).toEqual([]);
      const lowered = await rebuild(CLAIM);
      expect(await view(lowered, cookie)).toMatchObject({ amountWei: CLAIM.toString(), claim: first });
      expect(await claim(lowered, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
      expect(wallet.sent).toHaveLength(1);
    });

    it("moves only a confirmed row of the named transfer, and counts both tables", async () => {
      const repo = faucetRepo(db);
      const address = addr(1);
      const hash = `0x${"ab".repeat(32)}`;
      await repo.reserve({ address, amountWei: CLAIM, clientKey: "k", createdAt: now });
      await repo.markSent(address, { nonce: 0, hash, serialized: hash }, now);
      await repo.setAside(address, hash);
      expect(await history()).toEqual([]);
      await repo.confirm(address, hash, now);
      await repo.setAside(address, `0x${"cd".repeat(32)}`);
      expect(await history()).toEqual([]);
      await repo.setAside(address, hash);
      expect(await repo.find(address)).toBeNull();
      expect(await repo.settled(address)).toEqual([{ amountWei: CLAIM, txHash: hash, createdAt: now }]);
      await repo.reserve({ address, amountWei: CLAIM, clientKey: "k", createdAt: now });
      expect(await repo.countSince(now)).toBe(2);
      expect(await repo.countSince(now, "k")).toBe(2);
      expect(await repo.countSince(now, "other")).toBe(0);
    });
  });

  it("releases a reservation left without a hash once it is older than the timeout", async () => {
    const instance = await build();
    const cookie = await session(addr(1));
    await db.query("insert into faucet_claims (address, amount_wei, client_key, created_at) values ($1, $2::numeric, $3, $4::timestamptz)", [
      addr(1), CLAIM.toString(), "203.0.113.1", now.toISOString(),
    ]);
    later(TIMEOUT_MS);
    expect(await claim(instance, cookie)).toMatchObject(pending);
    expect(wallet.sent).toEqual([]);
    later(1);
    expect((await claim(instance, cookie)).status).toBe(200);
    expect(wallet.sent).toHaveLength(1);
  });

  it("caps all claims per UTC day", async () => {
    const instance = await build({ ...on, FAUCET_DAILY_CLAIMS: "2" });
    for (const i of [1, 2]) expect((await claim(instance, await session(addr(i)), `203.0.113.${i}`)).status).toBe(200);
    const third = await session(addr(3));
    expect(await claim(instance, third, "203.0.113.3")).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    expect((await view(instance)).available).toBe(false);
    expect(wallet.sent).toHaveLength(2);
    now = new Date("2026-12-23T00:00:01Z");
    expect((await view(instance)).available).toBe(true);
    expect((await claim(instance, third, "203.0.113.3")).status).toBe(200);
  });

  it("caps claims per client address per UTC day, an IPv6 /64 counting as one client", async () => {
    const instance = await build({ ...on, FAUCET_IP_DAILY_CLAIMS: "2" });
    expect((await claim(instance, await session(addr(1)), "2001:db8::1")).status).toBe(200);
    expect((await claim(instance, await session(addr(2)), "2001:db8::2")).status).toBe(200);
    const third = await session(addr(3));
    expect(await claim(instance, third, "2001:db8::3")).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect((await claim(instance, await session(addr(4)), "203.0.113.4")).status).toBe(200);
    now = new Date("2026-12-23T00:00:01Z");
    expect((await claim(instance, third, "2001:db8::3")).status).toBe(200);
  });

  it("sends nothing when the balance cannot cover the amount and its gas", async () => {
    const instance = await build();
    wallet.funds = CLAIM + GAS - 1n;
    expect(await claim(instance, await session(addr(1)))).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    expect((await view(instance)).available).toBe(false);
    expect(wallet.sent).toEqual([]);
    wallet.funds = CLAIM + GAS;
    expect((await claim(instance, await session(addr(1)))).status).toBe(200);
  });

  it("answers 503, not 500, when the balance cannot be read", async () => {
    const instance = await build();
    wallet.balanceFails = true;
    expect(await claim(instance, await session(addr(1)))).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    expect((await view(instance)).available).toBe(false);
  });

  it("records exactly what left the faucet", async () => {
    const instance = await build();
    for (const [i, mode] of (["success", "reverted", "success", "rejected", "success"] as const).entries()) {
      wallet.outcome = mode === "reverted" ? "reverted" : "success";
      wallet.broadcastMode = mode === "rejected" ? "rejected" : "accepted";
      await claim(instance, await session(addr(i + 1)), `203.0.113.${i + 1}`);
    }
    // The fifth transfer used the nonce of the rejected one, so the fourth account's row is released and sent again.
    wallet.broadcastMode = "accepted";
    expect(await claim(instance, await session(addr(4)), "203.0.113.4")).toMatchObject({ status: 409, code: "FAUCET_PENDING" });
    now = new Date(now.getTime() + 120_000);
    expect((await claim(instance, await session(addr(4)), "203.0.113.4")).status).toBe(200);
    expect(wallet.left).toBe(CLAIM * 4n);
    expect(await recorded()).toBe(wallet.left);
  });

  it("shows the faucet on /readyz and stays ready when it is empty", async () => {
    const instance = await build();
    wallet.funds = 0n;
    const res = await instance.inject({ method: "GET", url: "/readyz" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, faucetAddress: FAUCET_ADDRESS, faucetBalanceWei: "0" });
    wallet.balanceFails = true;
    const down = await instance.inject({ method: "GET", url: "/readyz" });
    expect(down.statusCode).toBe(200);
    expect(down.json()).toMatchObject({ ok: true, faucetAddress: FAUCET_ADDRESS, faucetBalanceWei: null });
  });
});

describe("faucet config", () => {
  const table = {
    TABLE_IDS: "1",
    HAND_LEDGER_ADDRESS: addr(0xa1),
    PLAYER_VAULT_ADDRESS: addr(0xa2),
    COMPLIANCE_REGISTRY_ADDRESS: addr(0xa3),
    RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
  };

  function errorOf(env: Record<string, string>): ServerConfigError | undefined {
    try {
      loadConfig(env);
    } catch (error) {
      if (error instanceof ServerConfigError) return error;
      throw error;
    }
    return undefined;
  }

  it("is off without a key, whatever else is set", () => {
    expect(loadConfig({ ...base, FAUCET_CLAIM_WEI: "5" }).faucet).toBeNull();
  });

  it("has the documented defaults", () => {
    expect(loadConfig(on).faucet).toMatchObject({ claimWei: CLAIM, dailyClaims: 100, ipDailyClaims: 3, rpcUrl: "https://rpc.adiri.tel" });
    expect(loadConfig({ ...on, TABLE_RPC_URL: "http://127.0.0.1:8545" }).faucet?.rpcUrl).toBe("http://127.0.0.1:8545");
  });

  it("refuses the relayer's key, however it is written", () => {
    for (const key of [table.RELAYER_PRIVATE_KEY, `0x${"AB".repeat(32)}`]) {
      const env = { ...base, ...table, RELAYER_PRIVATE_KEY: key.toLowerCase(), FAUCET_PRIVATE_KEY: key };
      expect(errorOf(env)?.key).toBe("FAUCET_PRIVATE_KEY");
      expect(errorOf(env)?.message).not.toContain(key.slice(2));
    }
  });

  it("refuses a faucet key off the testnet", () => {
    expect(errorOf({ ...on, TELCOIN_NETWORK: "mainnet" })?.key).toBe("FAUCET_PRIVATE_KEY");
  });

  it.each([
    ["FAUCET_PRIVATE_KEY", "0x1234"],
    ["FAUCET_PRIVATE_KEY", `0x${"00".repeat(32)}`],
    ["FAUCET_CLAIM_WEI", "0"],
    ["FAUCET_CLAIM_WEI", "0.25"],
    ["FAUCET_DAILY_CLAIMS", "-1"],
    ["FAUCET_IP_DAILY_CLAIMS", "many"],
  ])("refuses %s=%s", (key, value) => {
    expect(errorOf({ ...on, [key]: value })?.key).toBe(key);
  });
});
