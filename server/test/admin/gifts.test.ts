import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import type { Held } from "../../src/admin/balances";
import { loadAdminEnv } from "../../src/admin/env";
import { Gifts, MAX_GIFT_WEI, type GiftState } from "../../src/admin/gifts";
import type { Db } from "../../src/db/types";
import { FakeWallet } from "../faucetFake";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const ORIGIN = "https://site.example";
const ALICE = addr(1);
const CHIP = 10n ** 11n;
const START = 10n ** 19n;

let db: Db;
let wallet: FakeWallet;
let gifts: Gifts;
let clock: number;
let busy: string[] | null;
const reopen = (): Gifts => new Gifts({ db, wallet, busyAccounts: async () => busy, log: () => undefined, now: () => new Date(clock) });

beforeEach(async () => {
  db = await freshDb();
  await db.query(
    `insert into players (address, username, username_key, country, excluded_reason) values
     ($1, 'Alice', 'alice', 'US', null), ($2, 'Bob', 'bob', 'US', null), ($3, 'Out', 'out', 'US', 'self_excluded')`,
    [ALICE, addr(2), addr(3)],
  );
  wallet = new FakeWallet(addr(0x61f7), START, 21_000n);
  clock = Date.UTC(2026, 11, 23);
  busy = [addr(0xaaa), addr(0xfa)];
  gifts = reopen();
});
afterEach(() => db.close());

const states = async (): Promise<GiftState[]> => (await gifts.list(null)).map((g) => g.state);
const gift = (address: string = ALICE, chips = 50_000n) => ({ id: randomUUID() as string, address, amountWei: chips * CHIP });

describe("gifts", () => {
  it("sends exactly the amount to the player and notes that it arrived", async () => {
    await gifts.give(gift());
    expect(wallet.received(ALICE)).toBe(50_000n * CHIP);
    expect(await gifts.list(ALICE)).toMatchObject([{ username: "Alice", amount_wei: (50_000n * CHIP).toString(), state: "confirmed" }]);
    expect(await gifts.list(addr(2))).toEqual([]);
  });

  it("pays a form that is sent twice, or at the same moment, once", async () => {
    const same = gift();
    await Promise.all([gifts.give(same), gifts.give(same), gifts.give(same)]);
    await gifts.give(same);
    expect(wallet.received(ALICE)).toBe(same.amountWei);
    expect(wallet.transfers()).toBe(1);
  });

  it("sends two different gifts one after the other", async () => {
    await Promise.all([gifts.give(gift()), gifts.give(gift(addr(2)))]);
    expect([wallet.received(ALICE), wallet.received(addr(2))]).toEqual([50_000n * CHIP, 50_000n * CHIP]);
  });

  it("refuses strangers, excluded players, bad amounts and more than it holds, and sends nothing", async () => {
    await expect(gifts.give(gift(addr(99)))).rejects.toThrow("No registered player");
    await expect(gifts.give(gift(addr(3)))).rejects.toThrow("excluded");
    await expect(gifts.give({ ...gift(), amountWei: 0n })).rejects.toThrow("range");
    await expect(gifts.give({ ...gift(), amountWei: MAX_GIFT_WEI + 1n })).rejects.toThrow("range");
    wallet.funds = 50_000n * CHIP; // the amount, and nothing for gas
    await expect(gifts.give(gift())).rejects.toThrow("does not hold enough");
    wallet.balanceFails = true;
    await expect(gifts.give(gift())).rejects.toThrow("no answer");
    expect([wallet.transfers(), await states()]).toEqual([0, []]);
  });

  it("refuses to run on the relayer's or the faucet's account", async () => {
    busy = [wallet.address.toUpperCase().replace("0X", "0x")];
    await expect(gifts.give(gift())).rejects.toThrow("key of its own");
    busy = null; // the game server did not say which accounts are in use
    await expect(gifts.give(gift())).rejects.toThrow("could not be checked");
    expect(wallet.transfers()).toBe(0);
  });

  it("gives up a gift whose nonce another transaction used, after two looks, and then sends the next one", async () => {
    wallet.broadcastMode = "rejected";
    await gifts.give(gift());
    wallet.broadcastMode = "accepted";
    const other = await wallet.prepare(addr(77), 1n);
    await wallet.broadcast(other.serialized);
    wallet.mine(other.hash);
    await gifts.settle();
    await gifts.settle();
    clock += 60_000;
    await gifts.settle();
    expect(await states()).toEqual(["sent"]);
    clock += 10 * 60_000;
    await gifts.settle();
    expect(await states()).toEqual(["replaced"]);
    await gifts.give(gift(addr(2)));
    expect([wallet.received(ALICE), wallet.received(addr(2))]).toEqual([0n, 50_000n * CHIP]);
  });

  it("corrects a given-up gift whose receipt shows up late", async () => {
    wallet.clock = () => clock;
    wallet.receiptLagMs = 20 * 60_000;
    await gifts.give(gift());
    await gifts.settle();
    clock += 11 * 60_000;
    await gifts.settle();
    expect(await states()).toEqual(["replaced"]);
    clock += 11 * 60_000;
    await gifts.settle();
    expect([await states(), wallet.received(ALICE)]).toEqual([["confirmed"], 50_000n * CHIP]);
  });

  it("does not wait long for a receipt that never comes", async () => {
    wallet.receiptStatus = () => new Promise(() => undefined);
    const start = Date.now();
    await gifts.give(gift());
    expect(Date.now() - start).toBeLessThan(8_000);
    expect(await states()).toEqual(["sent"]);
  }, 15_000);

  it("lets one of two processes send at a time, and never brings a cancelled gift back", async () => {
    const second = reopen();
    wallet.onPrepare = async () => {
      await expect(second.give(gift(addr(2)))).rejects.toThrow("still on its way");
    };
    await gifts.give(gift());
    expect([wallet.received(ALICE), wallet.received(addr(2))]).toEqual([50_000n * CHIP, 0n]);
    wallet.onPrepare = async () => {
      clock += 61_000;
      await second.settle();
    };
    await expect(gifts.give(gift())).rejects.toThrow("cancelled meanwhile");
    expect(wallet.transfers()).toBe(1);
  });

  it("starts nothing for a form that waited too long, and refuses a used form with other values", async () => {
    const used = gift();
    await gifts.give(used);
    await expect(gifts.give({ ...used, amountWei: CHIP })).rejects.toThrow("used before");
    const balance = wallet.balance.bind(wallet);
    wallet.balance = async () => {
      clock += 11_000;
      return balance();
    };
    await expect(gifts.give(gift())).rejects.toThrow("too slowly");
    expect(wallet.transfers()).toBe(1);
  });

  it("works again once the database is back", async () => {
    const exec = db.exec.bind(db);
    db.exec = async () => {
      throw new Error("connection refused");
    };
    gifts = reopen();
    await expect(gifts.list(null)).rejects.toThrow("refused");
    db.exec = exec;
    await gifts.give(gift());
    expect(await states()).toEqual(["confirmed"]);
  });

  it("keeps a gift with a lost answer open, sends no other one meanwhile, and settles it when it lands", async () => {
    wallet.broadcastMode = "lost";
    wallet.outcome = "timeout";
    await gifts.give(gift());
    expect(await states()).toEqual(["sent"]);
    await expect(gifts.give(gift(addr(2)))).rejects.toThrow("still on its way");
    wallet.mine(wallet.pooled()[0]!.hash);
    await gifts.settle();
    expect(await states()).toEqual(["confirmed"]);
    wallet.broadcastMode = "accepted";
    wallet.outcome = "success";
    await gifts.give(gift(addr(2)));
    expect(wallet.received(ALICE)).toBe(50_000n * CHIP);
  });

  it("sends the same bytes again when the node never took them, also after a restart, and pays once", async () => {
    wallet.broadcastMode = "rejected";
    await gifts.give(gift());
    wallet.broadcastMode = "accepted";
    gifts = reopen();
    await gifts.settle();
    expect(wallet.sent).toHaveLength(1); // too early to repeat
    clock += 31_000;
    await gifts.settle();
    await gifts.settle();
    expect([wallet.sent.length, wallet.transfers()]).toEqual([2, 1]);
    wallet.mine(wallet.pooled()[0]!.hash);
    await gifts.settle();
    expect([wallet.received(ALICE), await states()]).toEqual([50_000n * CHIP, ["confirmed"]]);
  });

  it("notes a transfer that the wallet refuses", async () => {
    wallet.reverting.add(ALICE);
    await gifts.give(gift());
    expect([wallet.received(ALICE), await states()]).toEqual([0n, ["failed"]]);
  });

  it("cancels a gift that could not be signed, and one left behind before signing", async () => {
    wallet.prepareFails = true;
    await expect(gifts.give(gift())).rejects.toThrow("could not be signed");
    await db.query("insert into admin_gifts (id, address, amount_wei, state, created_at) values ($1, $2, 1, 'reserved', $3::timestamptz)", [randomUUID(), ALICE, new Date(clock).toISOString()]);
    wallet.prepareFails = false;
    await expect(gifts.give(gift())).rejects.toThrow("still on its way"); // another process may be signing it
    clock += 61_000;
    await gifts.give(gift());
    expect((await states()).sort()).toEqual(["cancelled", "cancelled", "confirmed"]);
    expect(wallet.transfers()).toBe(1);
  });
});

describe("the form", () => {
  const held = new Map<string, Held>([[ALICE, { wallet: 12_345n * CHIP, lobby: 678n * CHIP }]]);
  const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
  const app = (on = true) =>
    buildAdminApp({
      db, password: PASSWORD, serverUrl: "http://unused", houseBots: new Set(), serverStatus: async () => ({ ready: null, tables: [], claimWei: null }),
      balances: async () => held, ...(on ? { gifting: { gifts, webOrigin: ORIGIN } } : {}),
    });
  const url = `/admin/gift?to=${ALICE}`;
  const post = (chips: string, headers: Record<string, string> = {}, to = url, id: string = randomUUID()) =>
    app().inject({ method: "POST", url: to, headers: { authorization, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", ...headers }, payload: new URLSearchParams({ id, chips }).toString() });

  it("shows the pages in a few seconds while the chain never answers", async () => {
    const silent = (): Promise<never> => new Promise(() => undefined);
    Object.assign(wallet, { balance: silent, transferGasWei: silent, minedCount: silent, findReceipt: silent });
    const start = Date.now();
    const [list, page, form] = await Promise.all([app().inject({ url: "/admin", headers: { authorization } }), app().inject({ url, headers: { authorization } }), post("5")]);
    expect([list.statusCode, page.statusCode, form.statusCode]).toEqual([200, 200, 422]);
    expect(form.body).toContain("The chain gives no answer. Nothing was sent.");
    expect(Date.now() - start).toBeLessThan(10_000);
  }, 20_000);

  it("says that the gifts could not be read, and shows nothing of a database error", async () => {
    gifts.list = async () => {
      throw new Error("db-host-7 refused");
    };
    const page = await app().inject({ url, headers: { authorization } });
    expect(page.body).toContain("could not be read");
    expect(page.body).not.toContain("No chips given yet");
    await db.exec("alter table players rename to gone");
    const broken = await app().inject({ url, headers: { authorization } });
    expect([broken.statusCode, broken.body.includes("players")]).toEqual([500, false]);
  });

  it("gives the chips and leads back to the player's page", async () => {
    const res = await post("50,000");
    expect([res.statusCode, res.headers.location]).toEqual([303, url]);
    expect(wallet.received(ALICE)).toBe(50_000n * CHIP);
    const page = await app().inject({ url, headers: { authorization } });
    expect(page.body).toContain("arrived");
    expect(page.body).toContain("In wallet: 12,345 chips. In lobby: 678 chips.");
  });

  it("refuses a form of another site, and one without the password", async () => {
    for (const origin of ["https://evil.example", "null", "", `${ORIGIN}.evil.example`, "http://site.example"]) expect([origin, (await post("5", { origin })).statusCode]).toEqual([origin, 403]);
    expect((await post("5", { authorization: "" })).statusCode).toBe(401);
    const noOrigin = await app().inject({ method: "POST", url, headers: { authorization, "content-type": "application/x-www-form-urlencoded" }, payload: `id=${randomUUID()}&chips=5` });
    expect(noOrigin.statusCode).toBe(403);
    expect(wallet.transfers()).toBe(0);
  });

  it("does not send the browser's origin as null: the page's policy keeps it", async () => {
    expect((await app().inject({ url, headers: { authorization } })).headers["referrer-policy"]).toBe("same-origin");
  });

  it("never gives chips on a plain visit", async () => {
    await app().inject({ url: `${url}&chips=5&id=${randomUUID()}`, headers: { authorization } });
    expect(wallet.transfers()).toBe(0);
  });

  it("explains a bad amount and offers a new form", async () => {
    for (const chips of ["", "abc", "-5", "1e9", "0", "10,000,001", "0.0000000000001"]) {
      const res = await post(chips);
      expect([chips, res.statusCode]).toEqual([chips, 422]);
      expect(res.body).toContain('role="alert"');
    }
    expect((await post("5", {}, "/admin/gift?to=nobody")).statusCode).toBe(400);
    expect((await post("5", {}, url, "not-an-id")).statusCode).toBe(400);
    expect((await app().inject({ url: `/admin/gift?to=${addr(99)}`, headers: { authorization } })).statusCode).toBe(404);
    expect(wallet.transfers()).toBe(0);
  });

  it("shows balances in the list, and no way to give chips while that is off", async () => {
    const on = await app().inject({ url: "/admin", headers: { authorization } });
    expect(on.body).toContain('<td class="num">12,345</td><td class="num">678</td>');
    expect(on.body).toContain(`href="${url}"`);
    const off = await app(false).inject({ url: "/admin", headers: { authorization } });
    expect(off.body).not.toContain("Give chips");
    expect((await app(false).inject({ method: "POST", url, headers: { authorization, origin: ORIGIN } })).statusCode).toBe(404);
  });
});

describe("settings", () => {
  const base = { DATABASE_URL: "postgres://u:p@h/d", ADMIN_PASSWORD: PASSWORD, WEB_ORIGIN: ORIGIN, PLAYER_VAULT_ADDRESS: addr(5), TELCOIN_NETWORK: "adiri" };
  const key = `0x${"11".repeat(32)}`;

  it("turns gifts on with a key only, and gives only them a connection that may write", () => {
    expect(loadAdminEnv(base).gifts).toBeNull();
    const env = loadAdminEnv({ ...base, ADMIN_GIFT_KEY: key });
    expect(env.gifts).toEqual({ key, databaseUrl: base.DATABASE_URL, webOrigin: ORIGIN });
    expect(env.databaseUrl).toContain("read_only");
  });
  it("refuses gifts on mainnet, and never repeats a bad key", () => {
    expect(() => loadAdminEnv({ ...base, ADMIN_GIFT_KEY: key, TELCOIN_NETWORK: "mainnet" })).toThrow("Adiri testnet only");
    expect(() => loadAdminEnv({ ...base, ADMIN_GIFT_KEY: "0xsecret" })).toThrow(/^Invalid config key ADMIN_GIFT_KEY$/);
  });
});
