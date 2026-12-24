// The Admins page and the settings of the admin pass. A made-up reader of the pass contract.
import { adminPassAbi, ADIRI_PRESET_ENV, loadTelcoinNetwork } from "@telcoinpoker/shared";
import { encodeFunctionData, getAddress } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildAdminApp } from "../../src/admin/app";
import { loadAdminEnv } from "../../src/admin/env";
import { MODULES } from "../../src/admin/modules";
import { adminsPage } from "../../src/admin/pass/admins";
import type { PassReader } from "../../src/admin/pass/chain";
import type { Db } from "../../src/db/types";
import { addr, freshDb } from "../helpers";

const PASSWORD = "correct-horse-battery-staple";
const ISSUER = `0x${"ab".repeat(20)}`;
const OTHER = `0x${"cd".repeat(20)}`;
const PASS = `0x${"9a".repeat(20)}`;
const authorization = `Basic ${Buffer.from(`admin:${PASSWORD}`).toString("base64")}`;
const DATABASE_URL = "postgres://u:p@h:5432/d";

let db: Db;
beforeAll(async () => void (db = await freshDb()));
afterAll(() => db.close());

const reader: PassReader = {
  holds: async () => true,
  holders: async () => [{ address: ISSUER, id: 1n }, { address: OTHER, id: 3n }],
  issuer: async () => ISSUER,
};
const down: PassReader = {
  holds: () => Promise.reject(new Error("down")),
  holders: () => Promise.reject(new Error("down")),
  issuer: () => Promise.reject(new Error("down")),
};

function setup(pass: PassReader = reader, network = loadTelcoinNetwork(ADIRI_PRESET_ENV)) {
  const app = buildAdminApp({
    db,
    password: PASSWORD,
    serverUrl: "http://unused",
    houseBots: new Set(),
    serverStatus: async () => ({ ready: null, tables: null, claimWei: null }),
    modules: [adminsPage],
    adminPass: { reader: pass, address: PASS, network, webOrigin: "https://site.example", db },
  });
  return (url: string) => app.inject({ url, headers: { authorization } });
}

describe("the Admins page", () => {
  it("is one of the dashboard's pages", () => expect(MODULES).toContain(adminsPage));

  it("lists the holders, marks the issuer and you, and is marked in the navigation", async () => {
    const res = await setup()("/admin/admins");
    expect(res.statusCode).toBe(200);
    const rows = [...res.body.matchAll(/<tr><th>\d[\s\S]*?<\/tr>/g)].map((m) => m[0]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain(ISSUER);
    expect(rows[0]).toContain("issuer");
    expect(rows[1]).toContain(OTHER);
    expect(rows[1]).not.toContain("issuer");
    expect(rows[1]).toContain(`href="/admin/admins/revoke?holder=${OTHER}"`);
    expect(res.body).toContain('<a href="/admin/admins" aria-current="page">Admins</a>');
    expect(res.body.match(/>Admins<\/a>/g)).toHaveLength(1);
  });

  it("still opens, and says so, when the chain cannot be read", async () => {
    const res = await setup(down)("/admin/admins");
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("The chain cannot be read right now");
    expect(res.body).toContain("Issue a pass");
  });

  it("prepares the call that issues and the one that revokes, and sends neither", async () => {
    const get = setup();
    for (const [url, functionName, who] of [
      [`/admin/admins/issue?to=${getAddress(OTHER)}`, "issue", OTHER],
      [`/admin/admins/revoke?holder=${OTHER}`, "revoke", OTHER],
    ] as const) {
      const res = await get(url);
      expect(res.statusCode).toBe(200);
      const data = encodeFunctionData({ abi: adminPassAbi, functionName, args: [who as `0x${string}`] });
      for (const attribute of [`data-to="${PASS}"`, `data-data="${data}"`, 'data-chain-id="2017"', 'data-chain-name="Telcoin Adiri Testnet"', 'data-rpc="https://rpc.adiri.tel"', 'data-explorer="https://adiri.telscan.io"', 'data-symbol="TEL"', 'data-decimals="18"', `data-issuer="${ISSUER}"`]) {
        expect(res.body).toContain(attribute);
      }
      expect(res.body).toContain("Only the issuer");
      expect(res.body).toContain("transaction");
      expect(res.body).toContain('<script src="/admin/login.js" defer></script>');
    }
  });

  it("refuses what is not an address", async () => {
    const get = setup();
    for (const url of ["/admin/admins/issue", "/admin/admins/issue?to=0x12", `/admin/admins/issue?to=0x${"0".repeat(40)}`, "/admin/admins/revoke?holder=%22%3E"]) {
      expect((await get(url)).statusCode).toBe(400);
    }
  });
});

describe("the dashboard's own RPC address", () => {
  it("never reaches a page", async () => {
    const env = loadAdminEnv({ DATABASE_URL, ADMIN_PASS_ADDRESS: PASS, WEB_ORIGIN: "https://site.example", TELCOIN_NETWORK: "adiri", TABLE_RPC_URL: "https://private-rpc.example/secret-key" });
    expect(env.pass?.rpcUrl).toBe("https://private-rpc.example/secret-key");
    const get = setup(reader, env.pass!.network);
    for (const url of ["/admin", "/admin/login", "/admin/login.js", "/admin/admins", `/admin/admins/issue?to=${addr(5)}`, `/admin/admins/revoke?holder=${OTHER}`]) {
      const res = await get(url);
      expect([url, res.statusCode]).toEqual([url, 200]);
      expect(res.body).not.toContain("private-rpc");
    }
  });
});

describe("settings of the admin pass", () => {
  const base = { DATABASE_URL, ADMIN_PASS_ADDRESS: PASS, WEB_ORIGIN: "https://site.example", TELCOIN_NETWORK: "adiri" };

  it("is off without an address", () => {
    expect(loadAdminEnv({ DATABASE_URL, ADMIN_PASSWORD: PASSWORD, ADMIN_PASS_ADDRESS: "" }).pass).toBeNull();
  });

  it("needs no password, and no vault", () => {
    const env = loadAdminEnv(base);
    expect(env).toMatchObject({ password: "", chain: null, pass: { address: PASS, rpcUrl: "https://rpc.adiri.tel", webOrigin: "https://site.example" } });
    expect(env.pass?.network.chainId).toBe(2017);
    expect(env.actions).not.toBeNull();
  });

  it("still wants 12 characters of a password that is given", () => {
    expect(() => loadAdminEnv({ ...base, ADMIN_PASSWORD: "hunter2" })).toThrow(/^Invalid config key ADMIN_PASSWORD$/);
    expect(loadAdminEnv({ ...base, ADMIN_PASSWORD: PASSWORD }).password).toBe(PASSWORD);
  });

  it("names what is missing or wrong", () => {
    expect(() => loadAdminEnv({ ...base, ADMIN_PASS_ADDRESS: "0x12" })).toThrow(/^Invalid config key ADMIN_PASS_ADDRESS$/);
    expect(() => loadAdminEnv({ ...base, WEB_ORIGIN: "" })).toThrow(/^Invalid config key WEB_ORIGIN$/);
    expect(() => loadAdminEnv({ ...base, WEB_ORIGIN: "site.example" })).toThrow(/^Invalid config key WEB_ORIGIN$/);
    expect(() => loadAdminEnv({ ...base, TELCOIN_NETWORK: "" })).toThrow("TELCOIN_CHAIN_ID");
  });
});
