import type { ApiResponse, ServerMessage, TableServiceConfig } from "@telcoinpoker/shared";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { loadConfig, ServerConfigError } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { TableHub } from "../../src/table/hub";
import { TableLoop, createHandIdGenerator } from "../../src/table/tableLoop";
import { FakeLedger, LEDGER } from "./fakeLedger";
import { TEST_LOOP_OPTIONS } from "./harness";

const ORIGIN = "http://localhost:3000";
const KEY = `0x${"11".repeat(32)}`;
const ADDRS = {
  HAND_LEDGER_ADDRESS: LEDGER,
  PLAYER_VAULT_ADDRESS: "0x00000000000000000000000000000000000000a2" as const,
  COMPLIANCE_REGISTRY_ADDRESS: "0x00000000000000000000000000000000000000a3" as const,
};
const base = { DATABASE_URL: "pglite:memory", WEB_ORIGIN: ORIGIN, TELCOIN_NETWORK: "adiri" };

describe("table config", () => {
  it("starts on adiri without a source chain, and the table service is off by default", () => {
    const config = loadConfig(base);
    expect(config.telcoin.network.chainId).toBe(2017);
    expect(config.table).toBeNull();
  });

  it("reads the table service from env only, and fails naming the first missing key", () => {
    const on = loadConfig({ ...base, TABLE_IDS: "1,2", RELAYER_PRIVATE_KEY: KEY, ...ADDRS, TABLE_RPC_URL: "http://127.0.0.1:8545", TABLE_SEED_WAIT_SECONDS: "12" });
    expect(on.table?.tableIds).toEqual([1, 2]);
    expect(on.table?.rpcUrl).toBe("http://127.0.0.1:8545");
    expect(on.table?.loop.seedWaitMs).toBe(12_000);
    expect(on.table?.feeCeilingWei).toBe(1_000_000_000n);
    expect(loadConfig({ ...base, TABLE_IDS: "1", RELAYER_PRIVATE_KEY: KEY, ...ADDRS }).table?.rpcUrl).toBe("https://rpc.adiri.tel");
    try {
      loadConfig({ ...base, TABLE_IDS: "1", ...ADDRS });
      expect.unreachable();
    } catch (error) {
      expect((error as ServerConfigError).key).toBe("RELAYER_PRIVATE_KEY");
      expect((error as Error).message).not.toContain(KEY);
    }
    expect(() => loadConfig({ ...base, TABLE_IDS: "x", RELAYER_PRIVATE_KEY: KEY, ...ADDRS })).toThrow("TABLE_IDS");
    expect(() => loadConfig({ ...base, TABLE_IDS: "1", RELAYER_PRIVATE_KEY: "0x12", ...ADDRS })).toThrow("RELAYER_PRIVATE_KEY");
  });

  it("keeps mainnet's bridge-source requirement", () => {
    expect(() => loadConfig({ ...base, TELCOIN_NETWORK: "mainnet" })).not.toThrow();
  });
});

describe("table routes", () => {
  let app: FastifyInstance | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
  });

  async function start(): Promise<string> {
    const db = createDb("pglite:memory");
    await migrate(db);
    const ledger = new FakeLedger();
    const loops = new Map<number, TableLoop>();
    const ref: { hub: TableHub | null } = { hub: null };
    const loop = new TableLoop({
      table: 1,
      chain: ledger,
      sink: { publish: (t, m) => ref.hub?.publish(t, m), sendTo: (o, m) => ref.hub?.sendTo(o, m), isOnline: () => false },
      identity: async () => null,
      handIds: createHandIdGenerator(),
      options: TEST_LOOP_OPTIONS,
    });
    await loop.start();
    loops.set(1, loop);
    const hub = new TableHub({ chain: ledger, loops, identity: async () => null });
    ref.hub = hub;
    app = await buildApp({
      config: loadConfig(base),
      db,
      tables: {
        hub,
        loops,
        webOrigin: ORIGIN,
        info: {
          chainId: 2017,
          contracts: { complianceRegistry: ADDRS.COMPLIANCE_REGISTRY_ADDRESS, playerVault: ADDRS.PLAYER_VAULT_ADDRESS, handLedger: LEDGER },
          explorerUrl: null,
          publicWsUrl: null,
        },
      },
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    await loop.stop();
    return `127.0.0.1:${address.port}`;
  }

  it("serves the config in the standard envelope", async () => {
    const host = await start();
    const res = await fetch(`http://${host}/api/table/config`);
    const body = (await res.json()) as ApiResponse<TableServiceConfig>;
    expect(body.success).toBe(true);
    if (!body.success) return;
    expect(body.data.chainId).toBe(2017);
    expect(body.data.contracts.handLedger).toBe(LEDGER);
    expect(body.data.tables[0]?.rules.bigBlind).toBe("10");
    expect(body.data.wsUrl).toBe(`ws://${host}/ws`);
  });

  it("opens the game channel only for the web origin", async () => {
    const host = await start();
    const good = new WebSocket(`ws://${host}/ws`, { origin: ORIGIN });
    const first = await new Promise<ServerMessage>((resolve, reject) => {
      good.once("message", (data) => resolve(JSON.parse(data.toString()) as ServerMessage));
      good.once("error", reject);
    });
    expect(first.type).toBe("hello");
    good.close();
    for (const origin of ["http://evil.example", undefined]) {
      const bad = new WebSocket(`ws://${host}/ws`, origin === undefined ? {} : { origin });
      const status = await new Promise<string>((resolve) => {
        bad.once("unexpected-response", (_req, response) => resolve(String(response.statusCode)));
        bad.once("open", () => resolve("open"));
        bad.once("error", () => resolve("error"));
      });
      expect(status).toBe("403");
    }
  });
});
