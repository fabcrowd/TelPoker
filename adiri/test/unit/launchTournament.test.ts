import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { botSlots, closedTables, loadLaunchConfig, parseLaunchConfig, tableInput, type LaunchConfig } from "../../src/launch/config.js";
import { parseEnvFile, writeEnvFiles } from "../../src/launch/envFile.js";
import type { OnChainIdentity } from "../../src/launch/identity.js";
import { addMissingKeys, LAUNCH_ROLES, loadLaunchKey } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, REPO_ROOT, type LaunchTarget } from "../../src/launch/paths.js";
import { parseRecord, writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { statusLines, statusProblems, type LaunchStatus } from "../../src/launch/status.js";
import { applyTableSteps, planAddTables } from "../../src/launch/tables.js";
import { ADIRI } from "../../src/network.js";
import { addressOf } from "../../src/table/keys.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-tournament-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const CHIP = 100_000_000_000n;
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const hash = (n: number): `0x${string}` => `0x${String(n).padStart(64, "0")}`;
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };
/** A record's tables never carry `closed`: the config file says which tables are out of service. */
const tablesOf = (count: number): LaunchRecord["tables"] => config.tables.slice(0, count).map(({ closed: _closed, ...t }, i) => ({ id: i + 1, config: t }));
const recordOf = (count: number, who: LaunchRecord["roles"] = roles): LaunchRecord => ({
  network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 4, configHash: hash(1), deployedAt: "2026-12-27T12:00:00.000Z", deploymentBlock: 1_234n,
  contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles: who, tables: tablesOf(count),
  transactions: [{ kind: "createTable", hash: hash(7) }],
});
const chainWith = (count: number): OnChainIdentity => ({
  complianceSigner: roles.compliance, vaultOperator: roles.operator, vaultRegistry: addr(1), tableVault: addr(3), ledgerOperator: roles.operator, ledgerVault: addr(2), ledgerTreasury: roles.treasury,
  tableCount: count, flags: { operator: 4, compliance: 4, relayer: 4, treasury: 4 },
  tables: Object.fromEntries(config.tables.slice(0, count).map((t, i) => [i + 1, tableInput(t, roles.relayer)])),
  blindLevels: {},
});

type Raw = { tables: Record<string, unknown>[] };
const changed = (index: number, change: (table: Record<string, unknown>) => void): string => {
  const raw = JSON.parse(readFileSync(LAUNCH_CONFIG_FILE, "utf8")) as Raw;
  change(raw.tables[index]!);
  return JSON.stringify(raw);
};

describe("the tournament tables of the launch config", () => {
  it("are tables 9 and 10: six seats, 50/100 chips, 10,000 to 200,000, no rake, no fee, no bots", () => {
    expect(config.tables).toHaveLength(17);
    for (const table of config.tables.slice(8, 10)) {
      expect(table).toEqual({
        kind: "tournament", smallBlindWei: 50n * CHIP, bigBlindWei: 100n * CHIP, minBuyInWei: 10_000n * CHIP, maxBuyInWei: 200_000n * CHIP,
        maxSeats: 6, rakeBps: 0, rakeCapWei: 0n, actTimeoutSeconds: 45, seedTimeoutSeconds: 45, settleTimeoutSeconds: 60, handFeeWei: 0n,
      });
    }
    expect(config.tables.slice(0, 8).every((t) => t.kind === undefined)).toBe(true);
  });

  it.each<[string, string, unknown, RegExp]>([
    ["a rake", "rakeBps", 1, /a tournament table takes no rake/],
    ["a hand fee", "handFeeWei", "1", /a tournament table takes no hand fee/],
    ["house bots", "houseBots", 1, /a tournament table has no house bots/],
    ["a minimum under 100 big blinds", "minBuyInWei", String(9_999n * CHIP), /exactly 100 big blinds/],
    ["a minimum over 100 big blinds", "minBuyInWei", String(10_001n * CHIP), /exactly 100 big blinds/],
    ["a maximum without room for six doublings", "maxBuyInWei", String(128_000n * CHIP - 1n), /level 6/],
    ["another kind", "kind", "cash", /kind/],
  ])("are refused with %s", (_label, field, value, message) => {
    expect(() => parseLaunchConfig(changed(8, (t) => void (t[field] = value)))).toThrow(message);
  });

  it("take a maximum of exactly 20 big blinds of level 6", () => {
    expect(() => parseLaunchConfig(changed(8, (t) => void (t.maxBuyInWei = String(128_000n * CHIP))))).not.toThrow();
  });

  it("are refused as an eighteenth table", () => {
    const raw = JSON.parse(readFileSync(LAUNCH_CONFIG_FILE, "utf8")) as Raw;
    raw.tables.push(raw.tables[9]!);
    expect(() => parseLaunchConfig(JSON.stringify(raw))).toThrow(/tables/);
  });
});

describe("a closed table", () => {
  it("is table 4 only", () => {
    expect([...closedTables(config)]).toEqual([4]);
  });

  it("can only be said as closed: true", () => {
    expect(() => parseLaunchConfig(changed(3, (t) => void (t.closed = false)))).toThrow(/closed/);
  });

  it("is no change of the table for add-tables, closed or reopened", () => {
    expect(planAddTables(recordOf(8), config, chainWith(8)).map((s) => [s.kind, s.id])).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17].map((id) => ["create", id]));
    const reopened: LaunchConfig = { ...config, tables: config.tables.map(({ closed: _closed, ...t }) => t) };
    expect(planAddTables(recordOf(17), reopened, chainWith(17))).toEqual([]);
    const withFlag: LaunchRecord = { ...recordOf(17), tables: config.tables.map((t, i) => ({ id: i + 1, config: t })) };
    expect(planAddTables(withFlag, reopened, chainWith(17))).toEqual([]);
  });

  it("is written into no record", async () => {
    const shut: LaunchConfig = { ...config, tables: config.tables.map((t, i) => (i === 8 ? { ...t, closed: true as const } : t)) };
    const record = await applyTableSteps(recordOf(8), shut, planAddTables(recordOf(8), shut, chainWith(8)), async (s) => hash(s.id), () => undefined);
    expect(record.tables).toEqual(tablesOf(17));
  });

  it("leaves the live deployment's record readable and adds what it lacks", () => {
    const live = parseRecord(readFileSync(join(REPO_ROOT, "infra", "launch", "deployment.adiri.json"), "utf8"));
    const count = live.tables.length;
    const chain: OnChainIdentity = { ...chainWith(count), tables: Object.fromEntries(live.tables.map((t) => [t.id, tableInput(t.config, roles.relayer)])) };
    const steps = planAddTables({ ...recordOf(count), tables: live.tables }, config, chain);
    expect(steps.map((s) => s.id)).toEqual(config.tables.map((_, i) => i + 1).slice(count));
  });

  it("is left out of TABLE_IDS, HOUSE_BOTS and HOUSE_BOT_KEYS, and the other bots keep their keys", () => {
    const target: LaunchTarget = { mode: "real", keyDir: join(dir, "env", "keys"), recordFile: join(dir, "env", "deployment.adiri.json"), resultsDir: join(dir, "env", "results") };
    addMissingKeys(target.keyDir, 20);
    const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
    writeRecord(target, recordOf(10, who));
    const out = join(dir, "server.env");
    const botsOut = join(dir, "bots.env");
    writeEnvFiles(target, { out, botsOut, apiOrigin: "https://api.example.test", webOrigin: "https://example.test" }, 1n, undefined, undefined, closedTables(config));
    const server = parseEnvFile(readFileSync(out, "utf8"));
    const bots = parseEnvFile(readFileSync(botsOut, "utf8"));
    const slots = botSlots(tablesOf(10)).filter((s) => s.tableId !== 4);
    const byTable = (of: (bot: number) => string): string => [1, 2, 3].map((id) => `${id}:${slots.filter((s) => s.tableId === id).map((s) => of(s.bot)).join(",")}`).join(";");
    expect(server.TABLE_IDS).toBe("1,2,3,5,6,7,8,9,10");
    expect(server.HOUSE_BOTS).toBe(byTable((n) => addressOf(loadLaunchKey(target.keyDir, `bot-${n}`))));
    expect(bots.HOUSE_BOT_KEYS).toBe(byTable((n) => loadLaunchKey(target.keyDir, `bot-${n}`)));
    expect(server.WS_MAX_CONNECTIONS_PER_IP).toBe("35");
  });

  it("is called closed by the status, which still counts its money", () => {
    const status: LaunchStatus = {
      block: 5n, paused: false, balances: { operator: 1n, compliance: 1n, relayer: 10n, treasury: 0n }, ledgerBalance: 40n, vaultBalance: 0n, lobbies: [], identity: [],
      tables: config.tables.map((_, i) => ({ id: i + 1, openHand: 0n, phase: null, committed: 0n, heldFees: 0n, unswept: 0n, unclaimedFees: 0n, seats: i === 3 || i === 8 ? [{ seat: 0, owner: addr(20 + i), stack: 20n, leaving: false }] : [] })),
    };
    const text = statusLines(recordOf(10), status, 1n, closedTables(config)).join("\n");
    expect(statusProblems(status)).toEqual([]);
    expect(statusProblems({ ...status, ledgerBalance: 39n })[0]).toMatch(/1 wei are MISSING/);
    expect(text).toMatch(/Table 4: closed, blinds .*hand fee/);
    expect(text).toMatch(/Table 9: tournament, blinds .*rake 0 bps.*hand fee 0, .*0 house bot/);
    expect(text).toMatch(/Table 1: blinds/);
    expect(text.match(/closed/g)).toHaveLength(1);
  });
});
