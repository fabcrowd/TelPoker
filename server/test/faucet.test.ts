// The test-TEL claim: routes, caps, failures and the /readyz report, against a fake faucet wallet.
import type { ApiResponse, FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../src/config";
import type { Db } from "../src/db/types";
import type { FaucetWallet, TransferStatus } from "../src/faucet/wallet";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const KEY = generatePrivateKey();
const FAUCET_ADDRESS = privateKeyToAccount(KEY).address;
const CLAIM = 5_000_000_000_000_000n;
const GAS = 1_000n;
const SSR = "s".repeat(40);
const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "adiri", SSR_SHARED_SECRET: SSR };
const on = { ...base, FAUCET_PRIVATE_KEY: KEY };

class FakeWallet implements FaucetWallet {
  readonly address: Address = FAUCET_ADDRESS;
  funds = CLAIM * 100n;
  readonly sent: { to: Address; value: bigint; hash: Hex }[] = [];
  /** How the next transfers end; value leaves the faucet only on "success". */
  outcome: TransferStatus | "sendFails" | "timeout" = "success";
  balanceFails = false;
  receiptReadFails = false;
  readonly #mined = new Map<Hex, TransferStatus>();
  #next = 0;
  #out = 0n;

  get left(): bigint {
    return this.#out;
  }

  async balance(): Promise<bigint> {
    if (this.balanceFails) throw new Error("rpc down");
    return this.funds;
  }

  async transferGasWei(): Promise<bigint> {
    return GAS;
  }

  async send(to: Address, value: bigint): Promise<Hex> {
    await new Promise((r) => setTimeout(r, 5));
    if (this.outcome === "sendFails") throw new Error("send failed");
    this.#next += 1;
    const hash: Hex = `0x${this.#next.toString(16).padStart(64, "0")}`;
    this.sent.push({ to, value, hash });
    return hash;
  }

  async receiptStatus(hash: Hex): Promise<TransferStatus> {
    if (this.outcome === "timeout") throw new Error("no receipt after 1 ms");
    this.mine(hash, this.outcome === "reverted" ? "reverted" : "success");
    return this.#mined.get(hash) as TransferStatus;
  }

  /** The chain includes a sent transfer, whenever that is. */
  mine(hash: Hex, status: TransferStatus = "success"): void {
    this.#mined.set(hash, status);
    if (status !== "success") return;
    const value = this.sent.find((s) => s.hash === hash)?.value ?? 0n;
    this.funds -= value;
    this.#out += value;
  }

  async findReceipt(hash: Hex): Promise<TransferStatus | null> {
    if (this.receiptReadFails) throw new Error("rpc down");
    return this.#mined.get(hash) ?? null;
  }
}

describe("test-TEL claim", () => {
  let db: Db;
  let wallet: FakeWallet;
  let now: Date;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    db = await freshDb();
    wallet = new FakeWallet();
    now = new Date("2026-12-22T23:00:00Z");
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    await db.close();
  });

  async function build(env: Record<string, string> = on): Promise<FastifyInstance> {
    app = await buildApp({ config: loadConfig(env), db, faucetWallet: wallet, now: () => now });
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
    return { status: res.statusCode, code: body.success ? null : body.error.code, data: body.success ? body.data : null };
  }

  async function view(instance: FastifyInstance, cookie?: string): Promise<FaucetView> {
    const res = await instance.inject({ method: "GET", url: "/api/faucet", headers: cookie ? { cookie } : {} });
    expect(res.statusCode).toBe(200);
    return (res.json() as { data: FaucetView }).data;
  }

  const recorded = async (): Promise<bigint> => {
    const rows = await db.query<{ amount_wei: string }>("select amount_wei::text as amount_wei from faucet_claims");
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

  it.each(["sendFails", "reverted"] as const)("releases the reservation when the transfer ends as %s", async (outcome) => {
    const instance = await build();
    const cookie = await session(addr(1));
    wallet.outcome = outcome;
    expect(await claim(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    expect(await recorded()).toBe(0n);
    expect((await view(instance, cookie)).claim).toBeNull();
    wallet.outcome = "success";
    expect((await claim(instance, cookie)).status).toBe(200);
    expect(await recorded()).toBe(wallet.left);
  });

  const TIMEOUT_MS = 120_000;
  const later = (ms: number): void => {
    now = new Date(now.getTime() + ms);
  };
  const rows = () => db.query<{ tx_hash: string | null; confirmed_at: unknown }>("select tx_hash, confirmed_at from faucet_claims");

  /** A claim whose transfer was accepted by the node and got no receipt in time. */
  async function timedOut(): Promise<{ instance: FastifyInstance; cookie: string; hash: Hex }> {
    const instance = await build();
    const cookie = await session(addr(1));
    wallet.outcome = "timeout";
    expect(await claim(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    wallet.outcome = "success";
    return { instance, cookie, hash: wallet.sent[0]?.hash as Hex };
  }

  describe("a transfer without a receipt", () => {
    it("keeps the row with its hash, unconfirmed, and shows no claim", async () => {
      const { instance, cookie, hash } = await timedOut();
      expect(await rows()).toEqual([{ tx_hash: hash, confirmed_at: null }]);
      expect((await view(instance, cookie)).claim).toBeNull();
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
      expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
      expect(wallet.sent).toHaveLength(1);
    });

    it("is given up after twice the timeout, and the claim sends again", async () => {
      const { instance, cookie } = await timedOut();
      later(2 * TIMEOUT_MS + 1);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.sent).toHaveLength(2);
    });

    it("is released by a reverted receipt, and the claim sends again", async () => {
      const { instance, cookie, hash } = await timedOut();
      wallet.mine(hash, "reverted");
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(wallet.sent).toHaveLength(2);
      expect(wallet.left).toBe(await recorded());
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

  it("releases a reservation left without a hash once it is older than the timeout", async () => {
    const instance = await build();
    const cookie = await session(addr(1));
    await db.query("insert into faucet_claims (address, amount_wei, client_key, created_at) values ($1, $2::numeric, $3, $4::timestamptz)", [
      addr(1), CLAIM.toString(), "203.0.113.1", now.toISOString(),
    ]);
    later(TIMEOUT_MS);
    expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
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
    for (const [i, outcome] of (["success", "reverted", "success", "sendFails", "success"] as const).entries()) {
      wallet.outcome = outcome;
      await claim(instance, await session(addr(i + 1)), `203.0.113.${i + 1}`);
    }
    expect(wallet.left).toBe(CLAIM * 3n);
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
