// House bots are a label: HOUSE_BOTS in the config, `bot` on their seats, `houseBots` per table.
import type { ApiResponse, LobbyTableView } from "@telcoinpoker/shared";
import { getAddress } from "viem";
import { describe, expect, it } from "vitest";
import { loadConfig, ServerConfigError } from "../../src/config";
import { createDb, migrate } from "../../src/db";
import { buildApp } from "../../src/http/app";
import { TableHub } from "../../src/table/hub";
import type { TableLoop } from "../../src/table/tableLoop";
import { LEDGER } from "./fakeLedger";
import { setup } from "./harness";

const BOT_A = "0x00000000000000000000000000000000000000aa";
const BOT_B = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const BOT_C = "0x00000000000000000000000000000000000000cc";
const env = {
  DATABASE_URL: "pglite:memory",
  WEB_ORIGIN: "http://localhost:3000",
  TELCOIN_NETWORK: "adiri",
};
const tableEnv = {
  ...env,
  TABLE_IDS: "2,3",
  HAND_LEDGER_ADDRESS: LEDGER,
  PLAYER_VAULT_ADDRESS: LEDGER,
  COMPLIANCE_REGISTRY_ADDRESS: LEDGER,
  RELAYER_PRIVATE_KEY: `0x${"11".repeat(32)}`,
};

describe("HOUSE_BOTS", () => {
  it("is empty when unset", () => {
    expect(loadConfig(tableEnv).table?.houseBots).toEqual(new Map());
    expect(loadConfig({ ...tableEnv, HOUSE_BOTS: " " }).table?.houseBots).toEqual(new Map());
  });

  it("lists the addresses per table, in lower case", () => {
    const bots = loadConfig({ ...tableEnv, HOUSE_BOTS: `2:${BOT_A}, ${BOT_B} ; 3:${BOT_C};` }).table?.houseBots;
    expect(bots).toEqual(new Map([[2, new Set([BOT_A, BOT_B.toLowerCase()])], [3, new Set([BOT_C])]]));
  });

  it.each([
    ["a table that is not served", `1:${BOT_A}`],
    ["no table id", BOT_A],
    ["no address", "2:"],
    ["a bad address", "2:0x1234"],
    ["a wrong checksum", `2:${BOT_B.replace("fB", "Fb")}`],
    ["an address twice in one table", `2:${BOT_A},${BOT_A}`],
    ["an address at two tables, in two spellings", `2:${BOT_B};3:${BOT_B.toLowerCase()}`],
    ["a table twice", `2:${BOT_A};2:${BOT_C}`],
  ])("refuses %s", (_name, value) => {
    expect(() => loadConfig({ ...tableEnv, HOUSE_BOTS: value })).toThrowError(ServerConfigError);
    expect(() => loadConfig({ ...tableEnv, HOUSE_BOTS: value })).toThrowError(/HOUSE_BOTS/);
  });

  it("refuses a bot list without a table service", () => {
    expect(() => loadConfig({ ...env, HOUSE_BOTS: `2:${BOT_A}` })).toThrowError(/HOUSE_BOTS/);
  });
});

describe("house-bot marks", () => {
  it("marks the bot's seat in the table state and the lobby list", async () => {
    const bots = new Set<string>();
    const s = setup(
      [
        { seat: 0, stack: 1_000n, silentAction: true },
        { seat: 1, stack: 1_000n, silentAction: true },
      ],
      { houseBots: bots },
    );
    // One bot is seated, one is configured but away.
    bots.add(getAddress(s.players[1]?.address as string).toLowerCase()).add(BOT_A);
    await s.loop.start();
    const loops = new Map<number, TableLoop>([[1, s.loop]]);
    const hub = new TableHub({ chain: s.ledger, loops, identity: async () => null });
    const db = createDb("pglite:memory");
    await migrate(db);
    const app = await buildApp({
      config: loadConfig(env),
      db,
      tables: {
        hub,
        loops,
        webOrigin: env.WEB_ORIGIN,
        info: { chainId: 2017, contracts: { complianceRegistry: LEDGER, playerVault: LEDGER, handLedger: LEDGER }, explorerUrl: null, publicWsUrl: null },
      },
    });
    const state = s.loop.state();
    expect(state.houseBots).toBe(2);
    expect(state.seats.map((x) => [x.seat, x.bot])).toEqual([[0, false], [1, true]]);
    const res = await app.inject({ method: "GET", url: "/api/tables" });
    const lobby = (res.json() as ApiResponse<LobbyTableView[]> & { success: true }).data[0];
    expect(lobby?.houseBots).toBe(2);
    expect(lobby?.seats.map((x) => [x.seat, x.bot])).toEqual([[0, false], [1, true]]);
    await s.loop.stop(0);
    await app.close();
    await db.close();
  });

  it("says no bots for a table without any", async () => {
    const s = setup([{ seat: 0, stack: 1_000n }]);
    await s.loop.start();
    expect(s.loop.state().houseBots).toBe(0);
    expect(s.loop.state().seats[0]?.bot).toBe(false);
    await s.loop.stop(0);
  });
});
