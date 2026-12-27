import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEther, type Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { telAmount } from "../../src/launch/args.js";
import { botCount, botSlots, configHash,loadLaunchConfig, parseLaunchConfig, tableInput, type LaunchConfig } from "../../src/launch/config.js";
import { parseEnvFile, writeEnvFiles } from "../../src/launch/envFile.js";
import { drainKeys } from "../../src/launch/drainPlan.js";
import type { OnChainIdentity } from "../../src/launch/identity.js";
import { addMissingKeys, createLaunchKeys, keyFile, LAUNCH_ROLES, loadLaunchKey, missingKeyLines } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, REPO_ROOT, type LaunchTarget } from "../../src/launch/paths.js";
import { loadRecord, updateRecord, writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { helperWallets, statusLines, statusProblems, type LaunchStatus, type TableStatus } from "../../src/launch/status.js";
import { addTables, applyTableSteps, planAddTables, type TableStep } from "../../src/launch/tables.js";
import { rpcUrlFor } from "../../src/mode.js";
import { ADIRI } from "../../src/network.js";
import { addressOf } from "../../src/table/keys.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-tables-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const hash = (n: number): `0x${string}` => `0x${String(n).padStart(64, "0")}`;
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };
const tablesOf = (c: LaunchConfig, count: number): LaunchRecord["tables"] => c.tables.slice(0, count).map(({ closed: _closed, ...t }, i) => ({ id: i + 1, config: t }));
const recordOf = (count: number, who: LaunchRecord["roles"] = roles): LaunchRecord => ({
  network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 3, configHash: hash(1), deployedAt: "2026-12-22T12:00:00.000Z", deploymentBlock: 1_234n,
  contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles: who, tables: tablesOf(config, count),
  transactions: [{ kind: "createTable", hash: hash(7) }],
});
/** The chain as it is when the first `count` tables of the config exist. */
const chainWith = (count: number): OnChainIdentity => ({
  complianceSigner: roles.compliance, vaultOperator: roles.operator, vaultRegistry: addr(1), tableVault: addr(3), ledgerOperator: roles.operator, ledgerVault: addr(2), ledgerTreasury: roles.treasury,
  tableCount: count, flags: { operator: 4, compliance: 4, relayer: 4, treasury: 4 },
  tables: Object.fromEntries(config.tables.slice(0, count).map((t, i) => [i + 1, tableInput(t, roles.relayer)])),
  blindLevels: {},
});
const targetIn = (name: string): LaunchTarget => ({ mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") });

/** One chip on the testnet. */
const CHIP = 100_000_000_000n;
/** A table's money in chips: small blind, big blind, smallest and largest buy-in, hand fee, rake cap. */
type Row = [bigint, bigint, bigint, bigint, bigint, bigint];
const LOW: Row = [50n, 100n, 2_000n, 10_000n, 1n, 200n];
const MID: Row = [500n, 1_000n, 20_000n, 100_000n, 10n, 2_000n];
const HIGH: Row = [5_000n, 10_000n, 200_000n, 1_000_000n, 100n, 20_000n];
const tableRow = ([small, big, min, max, fee, cap]: Row, houseBots: number): LaunchConfig["tables"][number] => ({
  smallBlindWei: small * CHIP, bigBlindWei: big * CHIP, minBuyInWei: min * CHIP, maxBuyInWei: max * CHIP, maxSeats: 6, rakeBps: 500, rakeCapWei: cap * CHIP,
  actTimeoutSeconds: 45, seedTimeoutSeconds: 45, settleTimeoutSeconds: 60, handFeeWei: fee * CHIP, ...(houseBots === 0 ? {} : { houseBots }),
});
/** Five bot keys to each of the first four tables, in table order. */
const TWENTY_BOTS = Array.from({ length: 20 }, (_, i) => ({ tableId: Math.floor(i / 5) + 1, bot: i + 1 }));
/** `tableId:a,b,...` of the twenty bots, as HOUSE_BOTS and HOUSE_BOT_KEYS are written. */
const byBotTable = (of: (bot: number) => string): string => [1, 2, 3, 4].map((id) => `${id}:${TWENTY_BOTS.filter((b) => b.tableId === id).map((b) => of(b.bot)).join(",")}`).join(";");

// The tournament tables 9 and 10 and the closed table 4 are in launchTournament.test.ts.
describe("the eight cash tables of the launch config", () => {
  it("all have six seats, four with five house bots and four for players only", () => {
    expect(config.tables.slice(0, 8).map(({ closed: _closed, ...t }) => t)).toEqual([
      tableRow(LOW, 5), tableRow(LOW, 5), tableRow(MID, 5), tableRow(HIGH, 5),
      tableRow(LOW, 0), tableRow(LOW, 0), tableRow(MID, 0), tableRow(HIGH, 0),
    ]);
  });

  it("ask for twenty bot keys, five to each bot table", () => {
    expect(botCount(config)).toBe(20);
    expect(botSlots(tablesOf(config, 8))).toEqual(TWENTY_BOTS);
    const keyDir = join(dir, "twenty", "keys");
    const added = addMissingKeys(keyDir, botCount(config));
    expect(added.extra.map((k) => k.name)).toEqual(["faucet", "gifts", ...TWENTY_BOTS.map((b) => `bot-${b.bot}`)]);
  });

  it.each<[string, unknown]>([["negative", -1], ["a fraction", 1.5], ["a string", "1"], ["every seat", 6], ["more than the seats", 7]])("refuses houseBots that is %s", (_label, value) => {
    const raw = JSON.parse(readFileSync(LAUNCH_CONFIG_FILE, "utf8")) as { tables: Record<string, unknown>[] };
    (raw.tables[1] as Record<string, unknown>).houseBots = value;
    expect(() => parseLaunchConfig(JSON.stringify(raw))).toThrow(/houseBots/);
  });
});

describe("the plan of add-tables", () => {
  it("creates the sixteen tables that a one-table record lacks, with the record's relayer", () => {
    const steps = planAddTables(recordOf(1), config, chainWith(1));
    expect(steps.map((s) => [s.kind, s.id])).toEqual(Array.from({ length: 16 }, (_, i) => ["create", i + 2]));
    expect(steps.map((s) => s.table)).toEqual(tablesOf(config, 17).slice(1).map((t) => t.config));
    expect(steps.map((s) => tableInput(s.table, roles.relayer).maxSeats)).toEqual(Array<number>(16).fill(6));
  });

  it("does nothing when the record already has all seventeen", () => {
    expect(planAddTables(recordOf(17), config, chainWith(17))).toEqual([]);
  });

  it("takes over a table that was created but not recorded, and creates only the rest", () => {
    expect(planAddTables(recordOf(1), config, chainWith(2)).map((s) => [s.kind, s.id])).toEqual([["record", 2], ...Array.from({ length: 15 }, (_, i) => ["create", i + 3])]);
  });

  it.each<[string, OnChainIdentity, LaunchRecord, RegExp]>([
    ["a recorded table that differs from the chain", { ...chainWith(1), tables: { 1: { ...tableInput(config.tables[0]!, roles.relayer), handFee: 1n } } }, recordOf(1), /table 1 handFee/],
    ["another relayer on the recorded table", { ...chainWith(1), tables: { 1: tableInput(config.tables[0]!, addr(99)) } }, recordOf(1), /table 1 relayer/],
    ["an unrecorded table that is not the config's", { ...chainWith(2), tables: { ...chainWith(2).tables, 2: tableInput(config.tables[2]!, roles.relayer) } }, recordOf(1), /table 2 smallBlind/],
    ["more tables on the chain than in the config", { ...chainWith(17), tableCount: 18 }, recordOf(17), /tableCount is 18/],
    ["fewer tables on the chain than in the record", chainWith(1), recordOf(2), /tableCount is 1/],
    ["a recorded table that the config changed", chainWith(1), { ...recordOf(1), tables: [{ id: 1, config: { ...config.tables[0]!, rakeBps: 1 } }] }, /table 1 of the launch config differs/],
  ])("refuses %s", (_label, chain, record, message) => {
    expect(() => planAddTables(record, config, chain)).toThrow(message);
  });

  it("refuses a config with fewer tables than the record", () => {
    expect(() => planAddTables(recordOf(2), { ...config, tables: config.tables.slice(0, 1) }, chainWith(2))).toThrow(/fewer/);
  });
});

// A deployment of the four tables of 2026-12-22 is wound down with these tools while the config already names eight.
describe("a record of the old four tables against the config of eight", () => {
  const old: LaunchRecord["tables"] = [tableRow(HIGH, 0), tableRow(LOW, 2), { ...tableRow(LOW, 1), maxSeats: 2 }, tableRow(LOW, 0)].map((table, i) => ({ id: i + 1, config: table }));
  const oldRecord = (who: LaunchRecord["roles"] = roles): LaunchRecord => ({ ...recordOf(4, who), tables: old });
  const oldChain: OnChainIdentity = { ...chainWith(4), tables: Object.fromEntries(old.map((t) => [t.id, tableInput(t.config, roles.relayer)])) };

  it("is refused by add-tables", () => {
    expect(() => planAddTables(oldRecord(), config, oldChain)).toThrow(/table 1 of the launch config differs from the record/);
  });

  it("gets its three bots in the status, the drain and fund-bots, not the config's twenty", () => {
    expect(helperWallets(join(dir, "no-keys"), oldRecord()).bots.map((b) => [b.bot, b.tableId])).toEqual([[1, 2], [2, 2], [3, 3]]);
    expect(drainKeys(["bots"], oldRecord().tables)).toEqual(["bot-1", "bot-2", "bot-3"]);
    expect(botSlots(oldRecord().tables)).toHaveLength(3);
  });

  // `env` does not read the config's tables: at the current revision it writes the record's own tables and bots.
  it("has its env files written from the record alone", () => {
    const target = targetIn("old-env");
    addMissingKeys(target.keyDir, botCount(config));
    const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
    writeRecord(target, oldRecord(who));
    const out = join(dir, "old-server.env");
    writeEnvFiles(target, { out }, config.funding.relayerLowWei);
    const server = parseEnvFile(readFileSync(out, "utf8"));
    const bot = (n: number): Address => addressOf(loadLaunchKey(target.keyDir, `bot-${n}`));
    expect(server.TABLE_IDS).toBe("1,2,3,4");
    expect(server.HOUSE_BOTS).toBe(`2:${bot(1)},${bot(2)};3:${bot(3)}`);
  });
});

describe("add-tables and the contract revision", () => {
  it("is refused for a deployment of revision 2, before anything is read from the chain", async () => {
    const target: LaunchTarget = { ...targetIn("add-earlier"), mode: "fork" };
    writeRecord(target, { ...recordOf(1), mode: "fork", revision: 2 });
    const printed: string[] = [];
    await expect(addTables(target, config, true, (line) => void printed.push(line))).rejects.toThrow(/contract revision 2.*revision 4's rules/);
    expect(printed).toEqual([]);
  });
});

describe("the record while tables are added", () => {
  it("is saved after each table, so a crash keeps what was confirmed", async () => {
    const saved: LaunchRecord[] = [];
    const steps = planAddTables(recordOf(1), config, chainWith(1));
    const create = async (step: TableStep): Promise<`0x${string}`> => {
      if (step.id === 3) throw new Error("the RPC went away");
      return hash(step.id);
    };
    await expect(applyTableSteps(recordOf(1), config, steps, create, (r) => void saved.push(r))).rejects.toThrow(/went away/);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.tables.map((t) => t.id)).toEqual([1, 2]);
    expect(saved[0]!.transactions.at(-1)).toEqual({ kind: "createTable", hash: hash(2) });
    // Not every table is there yet, so the hash is still the deployment's.
    expect(saved[0]!.configHash).toBe(hash(1));
  });

  it("records the config's hash with the last table, and no transaction for a table taken over", async () => {
    const saved: LaunchRecord[] = [];
    const steps = planAddTables(recordOf(1), config, chainWith(17));
    await applyTableSteps(recordOf(1), config, steps, async () => { throw new Error("nothing to create"); }, (r) => void saved.push(r));
    const last = saved.at(-1)!;
    expect(last.tables).toEqual(tablesOf(config, 17));
    expect(last.configHash).toBe(configHash(config));
    expect(last.transactions).toHaveLength(1);
  });

  it("is rewritten in place, with the copy in the results, and never for another deployment", () => {
    const target = targetIn("update");
    writeRecord(target, recordOf(1));
    updateRecord(target, recordOf(2));
    expect(loadRecord(target).tables).toHaveLength(2);
    expect(readFileSync(join(target.resultsDir, "deployment.adiri.1234.json"), "utf8")).toBe(readFileSync(target.recordFile, "utf8"));
    expect(readdirSync(join(dir, "update")).sort()).toEqual(["deployment.adiri.json", "results"]);
    expect(() => updateRecord(target, { ...recordOf(2), deploymentBlock: 9n })).toThrow(/another deployment/);
  });
});

describe("the faucet and house-bot keys", () => {
  it("are added beside the four, which stay byte-identical", () => {
    const keyDir = join(dir, "add", "keys");
    createLaunchKeys(keyDir);
    const before = LAUNCH_ROLES.map((role) => readFileSync(keyFile(keyDir, role), "utf8"));
    const added = addMissingKeys(keyDir, 3);
    expect(added.core).toBeNull();
    expect(added.extra.map((k) => k.name)).toEqual(["faucet", "gifts", "bot-1", "bot-2", "bot-3"]);
    expect(LAUNCH_ROLES.map((role) => readFileSync(keyFile(keyDir, role), "utf8"))).toEqual(before);
    expect(readdirSync(keyDir).sort()).toEqual(["bot-1.key", "bot-2.key", "bot-3.key", "compliance.key", "faucet.key", "gifts.key", "operator.key", "relayer.key", "treasury.key"]);
    for (const k of added.extra) expect(addressOf(loadLaunchKey(keyDir, k.name))).toBe(k.address);
    const printed = missingKeyLines(keyDir, added).join("\n");
    for (const k of added.extra) {
      expect(printed).toContain(k.address);
      expect(printed).not.toContain(loadLaunchKey(keyDir, k.name).slice(2));
    }
  });

  it("only fill gaps on a later run", () => {
    const keyDir = join(dir, "later", "keys");
    const first = addMissingKeys(keyDir, 1);
    expect(first.core).not.toBeNull();
    const before = readdirSync(keyDir).map((f) => [f, readFileSync(join(keyDir, f), "utf8")]);
    expect(addMissingKeys(keyDir, 3).extra.map((k) => k.name)).toEqual(["bot-2", "bot-3"]);
    for (const [file, text] of before) expect(readFileSync(join(keyDir, file as string), "utf8")).toBe(text);
    expect(addMissingKeys(keyDir, 3).extra).toEqual([]);
    expect(missingKeyLines(keyDir, addMissingKeys(keyDir, 3)).join("\n")).toMatch(/nothing was added/);
  });

  it("are not added to a folder that holds only some of the four", () => {
    const keyDir = join(dir, "some", "keys");
    createLaunchKeys(keyDir);
    rmSync(keyFile(keyDir, "relayer"));
    expect(() => addMissingKeys(keyDir, 3)).toThrow(/refusing to overwrite/);
    expect(existsSync(keyFile(keyDir, "faucet"))).toBe(false);
  });
});

describe("the env files", () => {
  const target = targetIn("env");
  addMissingKeys(target.keyDir, 20);
  const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
  writeRecord(target, recordOf(8, who));
  const key = (name: Parameters<typeof loadLaunchKey>[1]): string => loadLaunchKey(target.keyDir, name);
  const botAddress = (n: number): Address => addressOf(loadLaunchKey(target.keyDir, `bot-${n}`));
  const origins = { apiOrigin: "https://api.example.test", webOrigin: "https://example.test" };
  const low = config.funding.relayerLowWei;

  it("hold exactly the named values", () => {
    const out = join(dir, "server.env");
    const botsOut = join(dir, "bots.env");
    const lines = writeEnvFiles(target, { out, botsOut, ...origins }, low, config.funding.faucetClaimWei);
    const server = parseEnvFile(readFileSync(out, "utf8"));
    expect(server).toEqual({
      TELCOIN_NETWORK: "adiri", TABLE_IDS: "1,2,3,4,5,6,7,8", TABLE_NUMBERS: "", HAND_LEDGER_ADDRESS: addr(3), PLAYER_VAULT_ADDRESS: addr(2), COMPLIANCE_REGISTRY_ADDRESS: addr(1),
      RELAYER_PRIVATE_KEY: key("relayer"), TABLE_RPC_URL: rpcUrlFor("real"), RELAYER_MIN_BALANCE_WEI: String(low),
      FAUCET_PRIVATE_KEY: key("faucet"), FAUCET_CLAIM_WEI: "1000000000000000000", HOUSE_BOTS: byBotTable((n) => botAddress(n)),
      WS_MAX_CONNECTIONS_PER_IP: "40",
    });
    expect(parseEnvFile(readFileSync(botsOut, "utf8"))).toEqual({
      TELCOIN_NETWORK: "adiri", HAND_LEDGER_ADDRESS: addr(3), PLAYER_VAULT_ADDRESS: addr(2), TABLE_RPC_URL: rpcUrlFor("real"),
      BOT_API_ORIGIN: origins.apiOrigin, BOT_WEB_ORIGIN: origins.webOrigin, HOUSE_BOT_KEYS: byBotTable((n) => key(`bot-${n}`)),
    });
    const botsText = readFileSync(botsOut, "utf8");
    for (const secret of [key("relayer"), key("faucet"), key("operator"), key("compliance"), key("treasury")]) expect(botsText).not.toContain(secret.slice(2));
    expect(botsText).not.toMatch(/DATABASE|POSTGRES|RELAYER|FAUCET/i);
    for (const name of ["operator", "compliance", "treasury", "bot-1"] as const) expect(readFileSync(out, "utf8")).not.toContain(key(name).slice(2));
    for (const secret of [key("relayer"), key("faucet"), ...TWENTY_BOTS.map((b) => key(`bot-${b.bot}`))]) expect(lines.join("\n")).not.toContain(secret.slice(2));
  });

  it("are refused inside the repo, and then neither file is written", () => {
    const fine = join(dir, "never.env");
    const inside = join(REPO_ROOT, "infra", "bots.env");
    expect(() => writeEnvFiles(target, { out: fine, botsOut: inside, ...origins }, low)).toThrow(/inside the repo/);
    expect(() => writeEnvFiles(target, { out: inside, botsOut: fine, ...origins }, low)).toThrow(/inside the repo/);
    expect([existsSync(fine), existsSync(inside)]).toEqual([false, false]);
  });

  it("are refused over an existing file, with one path for both, or without real origins", () => {
    const taken = join(dir, "taken.env");
    const fresh = join(dir, "fresh.env");
    writeFileSync(taken, "x");
    expect(() => writeEnvFiles(target, { out: fresh, botsOut: taken, ...origins }, low)).toThrow(/refusing to overwrite/);
    expect(() => writeEnvFiles(target, { out: fresh, botsOut: fresh, ...origins }, low)).toThrow(/two different files/);
    expect(() => writeEnvFiles(target, { botsOut: fresh, webOrigin: origins.webOrigin }, low)).toThrow(/--api-origin/);
    expect(() => writeEnvFiles(target, { botsOut: fresh, ...origins, webOrigin: "https://example.test/path" }, low)).toThrow(/--web-origin/);
    expect(() => writeEnvFiles(target, { botsOut: fresh, ...origins, apiOrigin: "http://example.test" }, low)).toThrow(/--api-origin/);
    expect(() => writeEnvFiles(target, {}, low)).toThrow(/--out/);
    expect(existsSync(fresh)).toBe(false);
  });
});

describe("the faucet's claim amount", () => {
  it("is optional in the config, and without it the server keeps its own default", () => {
    expect(config.funding.faucetClaimWei).toBe(1_000_000_000_000_000_000n);
    const raw = JSON.parse(readFileSync(LAUNCH_CONFIG_FILE, "utf8")) as { funding: Record<string, unknown> };
    delete raw.funding.faucetClaimWei;
    expect(parseLaunchConfig(JSON.stringify(raw)).funding.faucetClaimWei).toBeUndefined();
    raw.funding.faucetClaimWei = "0";
    expect(() => parseLaunchConfig(JSON.stringify(raw))).toThrow(/faucetClaimWei/);
    const target = targetIn("claim");
    // Table 1 has five house bots, whose addresses go into the server's file.
    addMissingKeys(target.keyDir, 5);
    const who = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(target.keyDir, r))])) as LaunchRecord["roles"];
    writeRecord(target, recordOf(1, who));
    const out = join(dir, "claim.env");
    writeEnvFiles(target, { out }, 1n);
    expect(Object.keys(parseEnvFile(readFileSync(out, "utf8")))).not.toContain("FAUCET_CLAIM_WEI");
  });
});

describe("the funding amounts", () => {
  it.each<[string, bigint]>([["0.1", 100_000_000_000_000_000n], ["0.7", 700_000_000_000_000_000n], ["1.000000000000000001", 1_000_000_000_000_000_001n], ["9007199254.740993", 9_007_199_254_740_993_000_000_000_000n]])("reads %s TEL as exact wei", (text, wei) => {
    expect(telAmount("--amount", text)).toBe(wei);
    expect(wei).toBe(parseEther(text));
  });
});

describe("the status of several tables", () => {
  const record = recordOf(8);
  const table = (id: number, stack: bigint): TableStatus => ({ id, openHand: 0n, phase: null, committed: 0n, heldFees: 0n, unswept: 1n, unclaimedFees: 2n, seats: [{ seat: 0, owner: addr(20 + id), stack, leaving: false }] });
  const status: LaunchStatus = {
    block: 5n, paused: false, balances: { operator: 1n, compliance: 1n, relayer: 10n, treasury: 0n }, ledgerBalance: 384n, vaultBalance: 5n,
    lobbies: [{ owner: addr(31), lobby: 5n }], identity: [], tables: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => table(id, BigInt(id) * 10n)),
    faucet: { address: addr(40), balance: parseEther("2") },
    bots: [{ tableId: 1, bot: 1, address: addr(41), balance: parseEther("0.5"), lobby: 5n }, { tableId: 4, bot: 20, address: null, balance: 0n, lobby: 0n }],
  };

  it("checks the contracts over all tables", () => {
    expect(statusProblems(status)).toEqual([]);
    expect(statusProblems({ ...status, ledgerBalance: 383n })[0]).toMatch(/1 wei are MISSING/);
  });

  it("lists every table, the faucet and each bot by table", () => {
    const text = statusLines(record, status, 1n).join("\n");
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) expect(text).toContain(`Table ${id}:`);
    expect(text).toMatch(/Table 3: .*6 seats.*5 house bot/);
    expect(text).toMatch(/Table 5: .*6 seats.*0 house bot/);
    expect(text).toContain(`faucet     ${addr(40)} holds 2 TEL`);
    expect(text).toContain(`bot-1 (table 1) ${addr(41)} holds 0.5 TEL in its wallet and 0.000000000000000005 TEL in the lobby`);
    expect(text).toMatch(/bot-20 \(table 4\) has no key/);
  });

  it("takes the addresses from the key folder, and says null where there is no key", () => {
    const keyDir = join(dir, "wallets", "keys");
    addMissingKeys(keyDir, 1);
    const wallets = helperWallets(keyDir, record);
    expect(wallets.faucet).toBe(addressOf(loadLaunchKey(keyDir, "faucet")));
    expect(wallets.bots).toEqual(TWENTY_BOTS.map((b) => ({ ...b, address: b.bot === 1 ? addressOf(loadLaunchKey(keyDir, "bot-1")) : null })));
  });
});
