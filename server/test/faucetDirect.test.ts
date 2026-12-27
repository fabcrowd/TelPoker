// The test-TEL claim paid straight into the lobby balance (PlayerVault.sponsorDeposit), against a fake faucet wallet.
import { authorizeSessionKeyTypedData, playerVaultAbi, pokerDomain, type ApiResponse, type FaucetClaimView, type FaucetDirectView, type FaucetSessionAuthorization } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { decodeFunctionData, getAddress, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../src/config";
import type { Db } from "../src/db/types";
import { buildApp } from "../src/http/app";
import { authRepo } from "../src/repos/auth";
import { FakeWallet } from "./faucetFake";
import { addr, freshDb, TEST_ORIGIN } from "./helpers";

const KEY = generatePrivateKey();
const FAUCET = privateKeyToAccount(KEY).address;
const RELAYER_KEY = generatePrivateKey();
const RELAYER = privateKeyToAccount(RELAYER_KEY).address;
const LEDGER = getAddress(addr(0x1001));
const VAULT = getAddress(addr(0x1002));
const REGISTRY = getAddress(addr(0x1003));
const CLAIM = 10n ** 18n;
const TO_WALLET = 10n ** 16n;
const WEEK = 7 * 24 * 60 * 60;
const SSR = "s".repeat(40);
const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: TEST_ORIGIN, TELCOIN_NETWORK: "adiri", SSR_SHARED_SECRET: SSR };
const table = {
  TABLE_IDS: "1",
  HAND_LEDGER_ADDRESS: LEDGER,
  PLAYER_VAULT_ADDRESS: VAULT,
  COMPLIANCE_REGISTRY_ADDRESS: REGISTRY,
  RELAYER_PRIVATE_KEY: RELAYER_KEY,
};
const on = { ...base, ...table, FAUCET_PRIVATE_KEY: KEY, FAUCET_CLAIM_WEI: CLAIM.toString() };

interface Signing {
  signer?: PrivateKeyAccount;
  owner?: Address;
  key?: Address;
  expiry?: number;
  nonce?: bigint;
  deadline?: number;
  chainId?: number;
  vault?: Address;
}

describe("test-TEL claim to the lobby balance", () => {
  let db: Db;
  let wallet: FakeWallet;
  let now: Date;
  let app: FastifyInstance | undefined;
  let logged: string;
  let player: PrivateKeyAccount;
  const sessionKey = privateKeyToAccount(generatePrivateKey()).address;

  const nowSeconds = (): number => Math.floor(now.getTime() / 1000);

  beforeEach(async () => {
    db = await freshDb();
    wallet = new FakeWallet(FAUCET, CLAIM * 100n, 1_000n);
    wallet.vaultSponsor = FAUCET;
    now = new Date("2026-12-22T12:00:00Z");
    wallet.clock = () => now.getTime();
    logged = "";
    player = privateKeyToAccount(generatePrivateKey());
  });
  afterEach(async () => {
    await app?.close();
    app = undefined;
    await db.close();
  });

  async function build(env: Record<string, string> = on): Promise<FastifyInstance> {
    await app?.close();
    const stream = { write: (line: string) => void (logged += line) };
    app = await buildApp({ config: loadConfig(env), db, faucetWallet: wallet, now: () => now, logger: { level: "debug", stream } });
    return app;
  }

  async function authorization(how: Signing = {}): Promise<FaucetSessionAuthorization> {
    const message = {
      owner: how.owner ?? player.address,
      key: how.key ?? sessionKey,
      expiry: BigInt(how.expiry ?? nowSeconds() + WEEK),
      nonce: how.nonce ?? 7n,
      deadline: BigInt(how.deadline ?? nowSeconds() + 600),
    };
    const signature = await (how.signer ?? player).signTypedData(authorizeSessionKeyTypedData(pokerDomain(how.chainId ?? 2017, how.vault ?? VAULT), message));
    return { key: message.key, expiry: message.expiry.toString(), nonce: message.nonce.toString(), deadline: message.deadline.toString(), signature };
  }

  const session = async (address: string = player.address): Promise<string> => `tp_session=${await authRepo(db).createSession(address)}`;

  async function claim(instance: FastifyInstance, cookie: string, payload?: object) {
    const res = await instance.inject({ method: "POST", url: "/api/faucet/claim", headers: { origin: TEST_ORIGIN, cookie }, ...(payload ? { payload } : {}) });
    const body = res.json() as ApiResponse<FaucetClaimView>;
    return { status: res.statusCode, code: body.success ? null : body.error.code, data: body.success ? body.data : null };
  }

  const direct = async (instance: FastifyInstance, cookie: string, how: Signing = {}) => claim(instance, cookie, { authorization: await authorization(how) });

  async function view(instance: FastifyInstance, cookie?: string): Promise<FaucetDirectView> {
    const res = await instance.inject({ method: "GET", url: "/api/faucet", headers: cookie ? { cookie } : {} });
    return (res.json() as { data: FaucetDirectView }).data;
  }

  const rows = async (): Promise<number> => (await db.query("select address from faucet_claims")).length;

  /** The call of a signed transfer. */
  const callOf = (hash: Hex) => {
    const data = wallet.dataOf(hash);
    if (data === undefined) throw new Error("this transfer has no call");
    return decodeFunctionData({ abi: playerVaultAbi, data });
  };

  it("offers the direct claim and pays the vault in one transaction with the signed key", async () => {
    const instance = await build();
    const cookie = await session();
    expect((await view(instance, cookie)).direct).toEqual({ vault: VAULT, toWalletWei: TO_WALLET.toString(), maxExpirySeconds: WEEK });
    const signed = await authorization();
    const result = await claim(instance, cookie, { authorization: signed });
    expect(result.status).toBe(200);
    expect(wallet.sent.map((s) => [s.to, s.value])).toEqual([[VAULT, CLAIM]]);
    expect(callOf(wallet.sent[0]!.hash)).toEqual({
      functionName: "sponsorDeposit",
      args: [player.address, TO_WALLET, getAddress(sessionKey), BigInt(signed.expiry), 7n, BigInt(signed.deadline), signed.signature],
    });
    expect(result.data).toEqual({ amountWei: CLAIM.toString(), txHash: wallet.sent[0]!.hash, claimedAt: now.toISOString() });
    expect(await claim(instance, cookie, { authorization: signed })).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    expect(wallet.sent).toHaveLength(1);
  });

  it("leaves a claim without a body as the plain transfer", async () => {
    const instance = await build();
    expect((await claim(instance, await session())).status).toBe(200);
    expect(wallet.sent.map((s) => [s.to, s.value])).toEqual([[player.address, CLAIM]]);
    expect(wallet.dataOf(wallet.sent[0]!.hash)).toBeUndefined();
  });

  describe("off", () => {
    const off: [string, () => void, Record<string, string>][] = [
      ["a vault without sponsor()", () => (wallet.vaultSponsor = null), on],
      ["another sponsor", () => (wallet.vaultSponsor = getAddress(addr(5))), on],
      ["no table", () => undefined, { ...base, FAUCET_PRIVATE_KEY: KEY, FAUCET_CLAIM_WEI: CLAIM.toString() }],
    ];
    it.each(off)("with %s: no `direct`, a body is refused before anything is reserved, the plain claim works", async (_name, arrange, env) => {
      arrange();
      const instance = await build(env);
      const cookie = await session();
      expect((await view(instance, cookie)).direct).toBeUndefined();
      expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_DIRECT_OFF" });
      expect([await rows(), wallet.sent.length]).toEqual([0, 0]);
      expect((await claim(instance, cookie)).status).toBe(200);
      expect(logged).not.toContain('"level":50');
    });

    it("reads the sponsor at start and again at most once a minute", async () => {
      wallet.vaultSponsor = null;
      const instance = await build();
      expect(wallet.sponsorReads).toBe(1);
      wallet.vaultSponsor = FAUCET;
      now = new Date(now.getTime() + 59_000);
      expect((await view(instance)).direct).toBeUndefined();
      expect(wallet.sponsorReads).toBe(1);
      now = new Date(now.getTime() + 1_000);
      expect((await view(instance)).direct).toBeDefined();
      expect(wallet.sponsorReads).toBe(2);
    });
  });

  const stranger = privateKeyToAccount(generatePrivateKey());
  const invalid: [string, () => Signing][] = [
    ["a signature by another wallet", () => ({ signer: stranger })],
    ["a message for another owner", () => ({ owner: stranger.address, signer: stranger })],
    ["another chain", () => ({ chainId: 1 })],
    ["another vault", () => ({ vault: LEDGER })],
    ["a passed deadline", () => ({ deadline: nowSeconds() })],
    ["a deadline more than an hour ahead", () => ({ deadline: nowSeconds() + 3601 })],
    ["a passed expiry", () => ({ expiry: nowSeconds() })],
    ["an expiry past the session-key lifetime", () => ({ expiry: nowSeconds() + WEEK + 1 })],
    ["a zero key", () => ({ key: zeroAddress })],
    ["the owner as key", () => ({ key: player.address })],
    ["the relayer as key", () => ({ key: RELAYER })],
    ["the faucet as key", () => ({ key: FAUCET })],
    ["the vault as key", () => ({ key: VAULT })],
    ["the hand ledger as key", () => ({ key: LEDGER })],
    ["the registry as key", () => ({ key: REGISTRY })],
  ];
  it.each(invalid)("refuses %s", async (_name, how) => {
    const instance = await build();
    expect(await direct(instance, await session(), how())).toMatchObject({ status: 400, code: "FAUCET_AUTHORIZATION_INVALID" });
    expect([await rows(), wallet.sent.length]).toEqual([0, 0]);
  });

  it("refuses a signature form the contract does not take", async () => {
    const instance = await build();
    const signed = await authorization();
    const signature = `${signed.signature.slice(0, -2)}00` as Hex;
    expect(await claim(instance, await session(), { authorization: { ...signed, signature } })).toMatchObject({ status: 400, code: "FAUCET_AUTHORIZATION_INVALID" });
    expect(await rows()).toBe(0);
  });

  it("refuses a malformed body", async () => {
    const instance = await build();
    const cookie = await session();
    const signed = await authorization();
    for (const bad of [null, {}, { ...signed, nonce: 7 }, { ...signed, nonce: (2n ** 256n).toString() }, { ...signed, expiry: "-1" }, { ...signed, key: "0x12" }]) {
      expect(await claim(instance, cookie, { authorization: bad })).toMatchObject({ status: 400 });
    }
    expect([await rows(), wallet.sent.length]).toEqual([0, 0]);
  });

  it("releases the reservation and sends nothing when the simulation reverts", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.simulation = "reverts";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_DIRECT_REFUSED" });
    expect([await rows(), wallet.sent.length, wallet.signedCount]).toEqual([0, 0, 0]);
    wallet.simulation = "fails";
    expect(await direct(instance, cookie)).toMatchObject({ status: 503, code: "FAUCET_UNAVAILABLE" });
    expect([await rows(), wallet.signedCount]).toEqual([0, 0]);
    wallet.simulation = "succeeds";
    expect((await direct(instance, cookie)).status).toBe(200);
  });

  it("makes no direct offer while the vault is paused", async () => {
    wallet.vaultPaused = true;
    const instance = await build();
    const cookie = await session();
    expect((await view(instance, cookie)).direct).toBeUndefined();
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_DIRECT_OFF" });
    expect([await rows(), wallet.sent.length]).toEqual([0, 0]);
  });

  it.each([
    ["the vault was paused within the last minute", () => void (wallet.vaultPaused = true)],
    ["the account is flagged", () => void wallet.flaggedOwners.add(player.address.toLowerCase())],
  ])("does not ask for a new signature when the simulation reverts because %s", async (_why, arrange) => {
    const instance = await build();
    const cookie = await session();
    expect((await view(instance, cookie)).direct).toBeDefined();
    arrange();
    wallet.simulation = "reverts";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_DIRECT_OFF" });
    expect([await rows(), wallet.sent.length]).toEqual([0, 0]);
    if (wallet.vaultPaused) expect((await view(instance, cookie)).direct).toBeUndefined();
  });

  it("pays once for two presses at once", async () => {
    const instance = await build();
    const cookie = await session();
    const signed = await authorization();
    const both = await Promise.all([claim(instance, cookie, { authorization: signed }), claim(instance, cookie, { authorization: signed })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(wallet.sent).toHaveLength(1);
  });

  it("sends the same bytes again when the node never got them", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.broadcastMode = "rejected";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_PENDING" });
    wallet.broadcastMode = "accepted";
    now = new Date(now.getTime() + 121_000);
    expect(await direct(instance, cookie, { nonce: 8n })).toMatchObject({ status: 409, code: "FAUCET_PENDING" });
    expect([wallet.transfers(), wallet.sent.length, wallet.signedCount]).toEqual([1, 2, 1]);
    wallet.mine(wallet.sent[0]!.hash);
    expect((await view(instance, cookie)).claim?.txHash).toBe(wallet.sent[0]!.hash);
  });

  it("does not pay again when the broadcast reply is lost", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.broadcastMode = "lost";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_PENDING" });
    wallet.broadcastMode = "accepted";
    wallet.mine(wallet.sent[0]!.hash);
    expect((await direct(instance, cookie)).data?.txHash).toBe(wallet.sent[0]!.hash);
    expect(wallet.transfers()).toBe(1);
  });

  it("lets the player claim again after a sponsored transaction reverted", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.outcome = "reverted";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_DIRECT_REFUSED" });
    expect(await rows()).toBe(0);
    wallet.outcome = "success";
    expect((await direct(instance, cookie, { nonce: 8n })).status).toBe(200);
    expect(wallet.transfers()).toBe(2);
  });

  it("releases a sponsored row whose revert is seen later", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.outcome = "timeout";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_PENDING" });
    wallet.mine(wallet.sent[0]!.hash, "reverted");
    const seen = await view(instance, cookie);
    expect([seen.claim, seen.failed, seen.amountWei]).toEqual([null, undefined, CLAIM.toString()]);
    expect(await rows()).toBe(0);
  });

  it("keeps a plain transfer's revert final", async () => {
    const instance = await build();
    const cookie = await session();
    wallet.outcome = "reverted";
    expect(await claim(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    wallet.outcome = "success";
    expect(await direct(instance, cookie)).toMatchObject({ status: 409, code: "FAUCET_CLAIMED" });
    expect(wallet.transfers()).toBe(1);
  });

  it("pays a top-up's difference into the lobby balance", async () => {
    let instance = await build({ ...on, FAUCET_CLAIM_WEI: (CLAIM / 2n).toString() });
    const cookie = await session();
    expect((await claim(instance, cookie)).status).toBe(200);
    instance = await build();
    expect((await direct(instance, cookie)).data?.amountWei).toBe((CLAIM / 2n).toString());
    expect([wallet.sent[1]!.to, wallet.sent[1]!.value]).toEqual([VAULT, CLAIM / 2n]);
  });

  it("sends nothing to the wallet when the amount owed is not above that part", async () => {
    const instance = await build({ ...on, FAUCET_CLAIM_WEI: TO_WALLET.toString() });
    const cookie = await session();
    expect((await view(instance, cookie)).direct?.toWalletWei).toBe("0");
    expect((await direct(instance, cookie)).status).toBe(200);
    expect(callOf(wallet.sent[0]!.hash).args?.[1]).toBe(0n);
  });

  it("never logs the signature or the signed bytes", async () => {
    const instance = await build();
    const cookie = await session();
    const signed = await authorization();
    wallet.broadcastMode = "lost";
    wallet.errorDetail = signed.signature;
    await claim(instance, cookie, { authorization: signed });
    expect(logged).toContain("faucet:");
    expect(logged).not.toContain(signed.signature.slice(2, 40));
  });

  it("refuses a set wallet part that is not below the claim amount", () => {
    expect(() => loadConfig({ ...on, FAUCET_TO_WALLET_WEI: CLAIM.toString() })).toThrow(ServerConfigError);
    expect(loadConfig({ ...on, FAUCET_TO_WALLET_WEI: "0" }).faucet?.toWalletWei).toBe(0n);
    expect(loadConfig(on).faucet?.toWalletWei).toBe(TO_WALLET);
    // The default claim is below the default wallet part: it still loads.
    expect(loadConfig({ ...base, FAUCET_PRIVATE_KEY: KEY }).faucet?.toWalletWei).toBe(TO_WALLET);
  });
});
