// The new-player proof against the eight tables: which tables it plays, what the lobby must show, and the run's keys.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PublicClient } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TableInfo } from "../../src/table/browser/newcomer/context.js";
import { cashTables, lineupProblems, LOBBY_ROWS, lobbyRowProblems, startBotsOf } from "../../src/table/browser/newcomer/expect.js";
import { depositFor, pickTables } from "../../src/table/browser/newcomer/flow.js";
import { botWei, connectedBots, perTable, rolesOf, servedTables } from "../../src/table/browser/newcomer/forkStack.js";
import { hostedTables } from "../../src/table/browser/newcomer/hosted.js";
import { botSlots, loadLaunchConfig } from "../../src/launch/config.js";
import { LAUNCH_CONFIG_FILE } from "../../src/launch/paths.js";
import { ADIRI } from "../../src/network.js";
import { generateRunKeys, MAX_RUN_PLAYERS } from "../../src/table/keys.js";

const ADDRESS = `0x${"1".repeat(40)}`;

const info = (id: number, houseBots: number, minBuyIn: bigint): TableInfo =>
  ({ id, houseBots, startBots: Math.min(2, houseBots), maxSeats: 6, minBuyIn }) as TableInfo;

/** The lineup of SPEC decision 2: tables 1-4 with five bots, 5-8 for players only. */
const lineup = [info(1, 5, 200n), info(2, 5, 200n), info(3, 5, 2_000n), info(4, 5, 20_000n), info(5, 0, 200n), info(6, 0, 200n), info(7, 0, 2_000n), info(8, 0, 20_000n)];

describe("the tables of the new-player proof", () => {
  it("plays table 1, fills table 2, sits alone at table 5 and goes straight to the dearest players-only table", () => {
    const picked = pickTables(lineup);
    expect([picked.quiet.id, picked.bots.id, picked.filled?.id, picked.straight.id]).toEqual([5, 1, 2, 8]);
    expect(depositFor(picked, 5_000n)).toBe(1_600n);
  });

  it("has no table to fill where no second bot table keeps only one seat for a person", () => {
    const picked = pickTables([info(1, 0, 200n), info(2, 2, 200n)]);
    expect([picked.bots.id, picked.filled]).toEqual([2, null]);
    expect(() => pickTables([info(1, 5, 200n)])).toThrow(/without bots/);
  });

  it("wants the tables it is told to, with their seats and their bots", () => {
    expect(lineupProblems(lineup, lineup)).toEqual([]);
    expect(lineupProblems(lineup.slice(0, 7), lineup)).toEqual(["table 8 is missing"]);
    expect(lineupProblems(lineup, lineup.filter((t) => t.id !== 4))).toEqual(["table 4: not a cash table in service"]);
    expect(lineupProblems(lineup.map((t) => (t.id === 3 ? { ...t, maxSeats: 2 } : t)), lineup)).toEqual(["table 3: 2 seats, expected 6"]);
    expect(lineupProblems(lineup.map((t) => (t.id === 5 ? { ...t, houseBots: 5 } : t)), lineup)).toEqual(["table 5: has bots, expected a table for players only"]);
    expect(lineupProblems(lineup.map((t) => (t.id === 4 ? { ...t, houseBots: 0 } : t)), lineup)).toEqual(["table 4: has no bots, expected a table with bots"]);
  });

  it("takes from the config the cash tables in service, and serves every table that is not closed or replaced", () => {
    const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
    expect(cashTables(config).map((t) => t.id)).toEqual([11, 12, 13, 14, 15, 16, 17]);
    expect(servedTables(config).map((t) => t.id)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(botSlots(servedTables(config)).map((s) => s.tableId)).toEqual([11, 12, 13].flatMap((id) => Array<number>(5).fill(id)));
  });

  it("counts no lobby row of a tournament table", () => {
    expect(LOBBY_ROWS).toBe('[data-testid^="lobby-row-"]:not([data-testid="lobby-row-9"]):not([data-testid="lobby-row-10"])');
  });

  it("leaves a running site's tournament tables out of what the walk knows, so it never sits at one", async () => {
    const listed = [1, 9, 10].map((id) => ({ id, smallBlind: "1", bigBlind: "2", minBuyIn: "200", maxBuyIn: "400", maxSeats: 6, houseBots: 0 }));
    const service = { chainId: ADIRI.chainId, contracts: { handLedger: ADDRESS, playerVault: ADDRESS, complianceRegistry: ADDRESS } };
    vi.stubGlobal("fetch", async (url: string) => ({ ok: true, status: 200, json: async () => ({ success: true, data: url.endsWith("/api/tables") ? listed : service }) }));
    const client = { getBlockNumber: async () => 1n, readContract: async () => ({ relayer: ADDRESS }) } as unknown as PublicClient;
    expect((await hostedTables("https://api.example", client)).map((t) => t.id)).toEqual([1]);
    vi.unstubAllGlobals();
  });

  it("starts two bots at most", () => {
    expect([startBotsOf(0), startBotsOf(1), startBotsOf(5)]).toEqual([0, 1, 2]);
  });
});

describe("a lobby row of the eight tables", () => {
  const table = { id: 1, smallBlind: 5_000_000_000_000n, bigBlind: 10_000_000_000_000n, minBuyIn: 200_000_000_000_000n, maxBuyIn: 1_000_000_000_000_000n, maxSeats: 6, houseBots: 5, startBots: 2 };
  const row = { name: "Table 12 bots join when you sit", blinds: "50 / 100", buyIn: "2,000 – 10,000", seats: "Seats 0/6", tags: ["Bots"] };

  it("says the bots that join, not the bots the table has", () => {
    expect(lobbyRowProblems(table, row)).toEqual([]);
    expect(lobbyRowProblems(table, { ...row, name: "Table 15 bots join when you sit" })).toHaveLength(1);
  });

  it("carries the one tag that fits the table, and six seats", () => {
    expect(lobbyRowProblems(table, { ...row, tags: [] })).toHaveLength(1);
    expect(lobbyRowProblems(table, { ...row, tags: ["Bots", "Players only"] })).toHaveLength(1);
    expect(lobbyRowProblems({ ...table, houseBots: 0, startBots: 0 }, { ...row, name: "Table 5", tags: ["Players only"] })).toEqual([]);
    expect(lobbyRowProblems(table, { ...row, seats: "Seats 0/2" })).toHaveLength(1);
  });
});

describe("the run's keys for twenty bots", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  });

  it("generates the newcomer, the bots, the faucet and the second wallet, and no more than that", () => {
    dir = mkdtempSync(join(tmpdir(), "tp-newcomer-keys-"));
    expect(MAX_RUN_PLAYERS).toBe(23);
    const keys = generateRunKeys(23, dir);
    const roles = rolesOf(keys, 20);
    expect(new Set([roles.newcomer, ...roles.bots, roles.faucet, roles.probe]).size).toBe(23);
    expect(() => generateRunKeys(24, dir)).toThrow("2 to 23 players");
  });

  it("writes five bots for each of the four bot tables", () => {
    const slots = botSlots([1, 2, 3, 4, 5].map((id) => ({ id, config: { houseBots: id === 5 ? 0 : 5 } })));
    const lists = perTable(slots, Array.from({ length: 20 }, (_, i) => `k${i + 1}`)).split(";");
    expect(lists).toEqual(["1:k1,k2,k3,k4,k5", "2:k6,k7,k8,k9,k10", "3:k11,k12,k13,k14,k15", "4:k16,k17,k18,k19,k20"]);
  });
});

describe("the house bots of the fork run", () => {
  it("are funded with three buy-ins of their own table and gas", () => {
    expect(botWei({ minBuyInWei: 2n * 10n ** 16n, maxBuyInWei: 10n ** 17n })).toBe(18n * 10n ** 16n + 2n * 10n ** 16n);
  });

  it("are counted once each, whatever a bot logs again", () => {
    const line = (bot: string, msg: string): string => JSON.stringify({ level: "info", msg, table: 1, bot });
    const seen = connectedBots();
    for (const text of [line("0xa", "connecting to the table"), line("0xa", "connecting to the table"), line("0xb", "sitting down"), "not a line of a bot"]) seen.add(text);
    expect(seen.count()).toBe(1);
    seen.add(line("0xb", "connecting to the table"));
    expect(seen.count()).toBe(2);
  });
});
