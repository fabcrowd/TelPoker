// Replacement tables: the rake is fixed when a table is created, so a new rake is a new table that takes the old one's
// number and house bots. The config holds both, and the record says which state the deployment is in.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address, PublicClient } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { botCount, botSlots, closedTables, loadLaunchConfig, parseLaunchConfig } from "../../src/launch/config.js";
import { drainKeys } from "../../src/launch/drainPlan.js";
import { parseEnvFile, writeEnvFiles, writeEnvFilesChecked } from "../../src/launch/envFile.js";
import { addMissingKeys, LAUNCH_ROLES, loadLaunchKey } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { statusLines, type LaunchStatus } from "../../src/launch/status.js";
import { ADIRI } from "../../src/network.js";
import { addressOf } from "../../src/table/keys.js";
import { WEB_ORIGIN } from "../../src/table/browser/env.js";
import { openTable } from "../../src/table/browser/onboard.js";
import type { Player } from "../../src/table/browser/player.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-replace-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const hash = (n: number): `0x${string}` => `0x${String(n).padStart(64, "0")}`;
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };
const tablesOf = (count: number): LaunchRecord["tables"] => config.tables.slice(0, count).map(({ closed: _closed, ...t }, i) => ({ id: i + 1, config: t }));
const recordOf = (count: number, who: LaunchRecord["roles"] = roles): LaunchRecord => ({
  network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 4, configHash: hash(1), deployedAt: "2026-12-27T12:00:00.000Z", deploymentBlock: 1_234n,
  contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles: who, tables: tablesOf(count),
  transactions: [{ kind: "createTable", hash: hash(7) }],
});
/** New id and the id of the table it replaces. */
const REPLACEMENTS = [[11, 1], [12, 2], [13, 3], [14, 5], [15, 6], [16, 7], [17, 8]] as const;

type Raw = { tables: Record<string, unknown>[] };
const changed = (change: (tables: Record<string, unknown>[]) => void): string => {
  const raw = JSON.parse(readFileSync(LAUNCH_CONFIG_FILE, "utf8")) as Raw;
  change(raw.tables);
  return JSON.stringify(raw);
};

describe("the replacement tables of the launch config", () => {
  it("are 11 to 17: every value of the replaced table, but a rake of 1 %", () => {
    expect(config.tables).toHaveLength(17);
    for (const [id, old] of REPLACEMENTS) {
      const { replaces, rakeBps, ...rest } = config.tables[id - 1]!;
      const { rakeBps: before, ...was } = config.tables[old - 1]!;
      expect([replaces, rakeBps, before]).toEqual([old, 100, 500]);
      expect(rest).toEqual(was);
    }
    expect(config.tables.slice(0, 10).every((t) => t.replaces === undefined)).toBe(true);
    expect([...closedTables(config)]).toEqual([4]);
  });

  it.each<[string, (tables: Record<string, unknown>[]) => void, RegExp]>([
    ["names itself", (t) => void (t[10]!.replaces = 11), /earlier table/],
    ["names a later table", (t) => void (t[10]!.replaces = 12), /earlier table/],
    ["names no table", (t) => void (t[10]!.replaces = 0), /replaces/],
    ["names a tournament table", (t) => void (t[10]!.replaces = 9), /cash table/],
    ["names a table already replaced", (t) => void (t[11]!.replaces = 1), /replaced twice/],
    ["has other house bots", (t) => void (t[10]!.houseBots = 4), /house bots of the table it replaces/],
  ])("is refused when it %s", (_label, change, message) => {
    expect(() => parseLaunchConfig(changed(change))).toThrow(message);
  });

  it("takes the replaced table's bot keys, so no new key is asked for and no bot is listed twice", () => {
    expect(botCount(config)).toBe(20);
    const slots = botSlots(tablesOf(17));
    expect(slots.map((s) => s.bot)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect([...new Set(slots.map((s) => s.tableId))]).toEqual([11, 12, 13, 4]);
    expect(drainKeys(["bots"], tablesOf(17))).toHaveLength(20);
    // Before the replacement is in the record the bots are the old table's; with one recorded, only that table's have moved.
    expect([...new Set(botSlots(tablesOf(10)).map((s) => s.tableId))]).toEqual([1, 2, 3, 4]);
    expect([...new Set(botSlots(tablesOf(11)).map((s) => s.tableId))]).toEqual([11, 2, 3, 4]);
  });
});

describe("launch:env with replacement tables", () => {
  const env = (name: string, count: number): { server: Record<string, string>; bots: Record<string, string>; key: (bot: number) => `0x${string}` } => {
    const target: LaunchTarget = { mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") };
    addMissingKeys(target.keyDir, 20);
    const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
    writeRecord(target, recordOf(count, who));
    const out = join(dir, name, "server.env");
    const botsOut = join(dir, name, "bots.env");
    writeEnvFiles(target, { out, botsOut, apiOrigin: "https://api.example.test", webOrigin: "https://example.test" }, 1n, undefined, undefined, closedTables(config));
    return { server: parseEnvFile(readFileSync(out, "utf8")), bots: parseEnvFile(readFileSync(botsOut, "utf8")), key: (bot) => loadLaunchKey(target.keyDir, `bot-${bot}`) };
  };
  const five = (first: number, of: (bot: number) => string): string => Array.from({ length: 5 }, (_, i) => of(first + i)).join(",");
  const lists = (ids: readonly number[], of: (bot: number) => string): string => ids.map((id, i) => `${id}:${five(5 * i + 1, of)}`).join(";");

  it("serves the old tables and no number while the record has no replacement", () => {
    const { server } = env("before", 10);
    expect(server.TABLE_IDS).toBe("1,2,3,5,6,7,8,9,10");
    expect(server.TABLE_NUMBERS).toBe("");
  });

  it("closes a table as soon as the record holds its replacement, with the same bot keys", () => {
    const { server, bots, key } = env("after", 17);
    expect(server.TABLE_IDS).toBe("9,10,11,12,13,14,15,16,17");
    expect(server.TABLE_NUMBERS).toBe("11:1,12:2,13:3,14:5,15:6,16:7,17:8");
    expect(server.HOUSE_BOTS).toBe(lists([11, 12, 13], (n) => addressOf(key(n))));
    expect(bots.HOUSE_BOT_KEYS).toBe(lists([11, 12, 13], key));
    expect(server.WS_MAX_CONNECTIONS_PER_IP).toBe("35");
  });

  it("follows the record table by table when add-tables stopped half way", () => {
    const { server } = env("half", 12);
    expect(server.TABLE_IDS).toBe("3,5,6,7,8,9,10,11,12");
    expect(server.TABLE_NUMBERS).toBe("11:1,12:2");
  });
});

describe("launch:status with replacement tables", () => {
  it("names the number and the id, and calls the replaced table closed", () => {
    const status: LaunchStatus = {
      block: 5n, paused: false, balances: { operator: 1n, compliance: 1n, relayer: 10n, treasury: 3n }, ledgerBalance: 0n, vaultBalance: 0n, lobbies: [], identity: [],
      tables: config.tables.map((_, i) => ({ id: i + 1, openHand: 0n, phase: null, committed: 0n, heldFees: 0n, unswept: 0n, unclaimedFees: 0n, seats: [] })),
      bots: [{ tableId: 11, bot: 1, address: null, balance: 0n, lobby: 0n }],
    };
    const text = statusLines(recordOf(17), status, 1n, closedTables(config)).join("\n");
    expect(text).toContain("Table 8 (id 17): blinds");
    expect(text).toContain("Table 8: closed, blinds");
    expect(text).toContain("Table 1 (id 11): blinds");
    expect(text).toContain("bot-1 (table 1, id 11)");
    expect(text).toMatch(/treasury +0x\w+ holds 0\.000000000000000003 TEL/);
  });
});

describe("the table a browser run opens", () => {
  it("is table 1 unless the run names another, as the rehearsal does", async () => {
    const opened: string[] = [];
    const page = { goto: async (url: string) => void opened.push(url), evaluate: async () => ({ state: "ready" }) };
    const player = { label: "p", page } as unknown as Player;
    await openTable(player);
    await openTable(player, 11);
    expect(opened).toEqual([`${WEB_ORIGIN}/table/1`, `${WEB_ORIGIN}/table/11`]);
  });
});

describe("launch:env while a replaced table is still in use", () => {
  const EMPTY = addr(0);
  const client = (seatAt: number | null, handAt: number | null): PublicClient => ({
    readContract: async ({ functionName, args }: { functionName: string; args: [number, number?] }) => {
      if (functionName === "openHandOf") return args[0] === handAt ? 7n : 0n;
      return args[0] === seatAt && args[1] === 3 ? [addr(50), 1n, false] : [EMPTY, 0n, false];
    },
  }) as unknown as PublicClient;
  const write = (name: string, count: number, chain: PublicClient, replacedChecked = false): { run: Promise<string[]>; out: string } => {
    const target: LaunchTarget = { mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") };
    addMissingKeys(target.keyDir, 20);
    const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
    writeRecord(target, recordOf(count, who));
    const out = join(dir, name, "server.env");
    return { run: writeEnvFilesChecked(target, { out }, 1n, undefined, undefined, closedTables(config), replacedChecked, chain), out };
  };

  it.each<[string, number | null, number | null, RegExp]>([
    ["a seat", 8, null, /table 8 \(replaced by 17\): 1 seat/],
    ["an open hand", null, 1, /table 1 \(replaced by 11\): hand 7 is open/],
  ])("refuses over %s there and writes nothing", async (name, seatAt, handAt, message) => {
    const { run, out } = write(name.replaceAll(" ", "-"), 17, client(seatAt, handAt));
    await expect(run).rejects.toThrow(message);
    await expect(run).rejects.toThrow(/--replaced-checked.*Nothing was written/);
    expect(existsSync(out)).toBe(false);
  });

  it("writes when the replaced tables are empty, whatever sits at the others", async () => {
    const { run, out } = write("empty", 17, client(4, 9));
    await run;
    expect(existsSync(out)).toBe(true);
  });

  it("writes over a seat with --replaced-checked", async () => {
    const { run, out } = write("checked", 17, client(8, null), true);
    await run;
    expect(existsSync(out)).toBe(true);
  });

  it("reads no chain while nothing is replaced", async () => {
    const { run } = write("none", 10, {} as PublicClient);
    await expect(run).resolves.not.toHaveLength(0);
  });
});
