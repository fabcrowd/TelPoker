import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { parseFlags, targetOf, telAmount } from "../../src/launch/args.js";
import { configHash, loadLaunchConfig, operatorNeedWei, parseLaunchConfig, tableInput } from "../../src/launch/config.js";
import { shortfallMessage } from "../../src/launch/deploy.js";
import { envFileText, parseEnvFile, serverSettings, writeEnvFiles, writeServerEnv } from "../../src/launch/envFile.js";
import { identityProblems, type OnChainIdentity } from "../../src/launch/identity.js";
import { addMissingKeys, createLaunchKeys, keyFile, keygenLines, LAUNCH_ROLES, loadLaunchKey, loadRecordedKey } from "../../src/launch/keys.js";
import { flagNames, flagRefusal, parseFlagNames, sweepRefusal } from "../../src/launch/operate.js";
import { assertKeyDir, defaultLaunchKeyDir, forkTarget, isInside, LAUNCH_CONFIG_FILE, newForkDir, realTarget, REPO_ROOT, type LaunchTarget } from "../../src/launch/paths.js";
import { assertNotDeployed, deploymentOf, LAUNCH_TOOL_REVISIONS, loadRecord, parseRecord, recordText, writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { ledgerOwes, statusLines, statusProblems, type LaunchStatus } from "../../src/launch/status.js";
import { rpcUrlFor } from "../../src/mode.js";
import { ADIRI } from "../../src/network.js";
import * as proven from "../../src/table/config.js";
import { addressOf } from "../../src/table/keys.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-launch-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const configText = readFileSync(LAUNCH_CONFIG_FILE, "utf8");
const config = parseLaunchConfig(configText);
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const hash = (n: number): `0x${string}` => `0x${String(n).padStart(64, "0")}`;

type Raw = { network: string; tables: Record<string, unknown>[]; funding: Record<string, unknown> } & Record<string, unknown>;
const changed = (change: (raw: Raw) => void): string => {
  const raw = JSON.parse(configText) as Raw;
  change(raw);
  return JSON.stringify(raw);
};
const table = (raw: Raw): Record<string, unknown> => raw.tables[0] as Record<string, unknown>;

const recordOf = (roles: LaunchRecord["roles"], over: Partial<LaunchRecord> = {}): LaunchRecord => ({
  network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 3, configHash: configHash(config), deployedAt: "2026-12-22T12:00:00.000Z", deploymentBlock: 1_234n,
  contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.slice(0, 1).map((t, i) => ({ id: i + 1, config: t })),
  transactions: [{ kind: "createTable", hash: hash(7) }], ...over,
});
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };
const targetIn = (name: string): LaunchTarget => ({ mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") });

describe("the launch config", () => {
  it("in the repo holds the parameters the real runs proved", () => {
    // Tables 4 and 8 are the 5,000/10,000 chip tables, the parameters of the proven runs.
    const tables = loadLaunchConfig(LAUNCH_CONFIG_FILE).tables;
    for (const high of [tables[3], tables[7]]) {
      expect(tableInput(high as NonNullable<typeof high>, addr(13))).toEqual({
        smallBlind: proven.SMALL_BLIND_WEI, bigBlind: proven.BIG_BLIND_WEI, minBuyIn: proven.MIN_BUY_IN_WEI, maxBuyIn: proven.MAX_BUY_IN_WEI, maxSeats: proven.MAX_SEATS,
        rakeBps: proven.RAKE_BPS, rakeCap: proven.RAKE_CAP_WEI, actTimeout: proven.ACT_TIMEOUT_SECONDS.real, seedTimeout: proven.SEED_TIMEOUT_SECONDS.real,
        settleTimeout: proven.SETTLE_TIMEOUT_SECONDS.real, relayer: addr(13), handFee: proven.HAND_FEE_WEI,
      });
    }
  });

  it("refuses unknown keys on every level", () => {
    expect(() => parseLaunchConfig(changed((r) => void (r.extra = 1)))).toThrow(/extra/);
    expect(() => parseLaunchConfig(changed((r) => void (table(r).ante = "1")))).toThrow(/ante/);
    expect(() => parseLaunchConfig(changed((r) => void (r.funding.tip = "1")))).toThrow(/tip/);
  });

  it.each<[string, (r: Raw) => void, RegExp]>([
    ["an amount as a number", (r) => void (table(r).bigBlindWei = 1), /bigBlindWei/],
    ["an amount in TEL", (r) => void (table(r).bigBlindWei = "0.001"), /whole number of wei/],
    ["a missing field", (r) => void delete table(r).handFeeWei, /handFeeWei/],
    ["another network", (r) => void (r.network = "mainnet"), /network/],
    ["no table", (r) => void (r.tables = []), /tables/],
    ["a hand fee above the big blind", (r) => void (table(r).handFeeWei = "1000000000000001"), /handFeeWei must be at most/],
    ["a minimum buy-in above the maximum", (r) => void (table(r).minBuyInWei = "100000000000000001"), /minBuyInWei/],
    ["an act clock the server refuses", (r) => void (table(r).actTimeoutSeconds = 14), /actTimeoutSeconds/],
    ["a seed timeout the server refuses", (r) => void (table(r).seedTimeoutSeconds = 29), /seedTimeoutSeconds/],
    ["a rake above the contract's limit", (r) => void (table(r).rakeBps = 1001), /rakeBps/],
    ["a low mark at the start balance", (r) => void (r.funding.relayerLowWei = r.funding.relayerStartWei), /relayerLowWei/],
  ])("refuses %s", (_label, change, message) => {
    expect(() => parseLaunchConfig(changed(change))).toThrow(message);
  });

  it("hashes the values, not the file's layout", () => {
    expect(configHash(parseLaunchConfig(JSON.stringify(JSON.parse(configText))))).toBe(configHash(config));
    expect(configHash(parseLaunchConfig(changed((r) => void (table(r).rakeBps = 499))))).not.toBe(configHash(config));
  });

  it("says what the operator needs, and is quiet at exactly that amount", () => {
    const need = operatorNeedWei(config);
    expect(need).toBe(config.funding.relayerStartWei + config.funding.complianceGasWei + config.funding.operatorGasReserveWei);
    expect(shortfallMessage(addr(11), need, need)).toBeNull();
    expect(shortfallMessage(addr(11), need - 1n, need)).toContain(`${addr(11)} holds`);
  });
});

describe("where launch files may go", () => {
  it("keeps keys out of the repo, except a fork's", () => {
    expect(() => assertKeyDir(join(REPO_ROOT, "infra", "launch"))).toThrow(/inside the repo/);
    expect(() => assertKeyDir(REPO_ROOT)).toThrow(/inside the repo/);
    expect(() => assertKeyDir(join(newForkDir(), "keys"))).not.toThrow();
    expect(() => assertKeyDir(defaultLaunchKeyDir(dir))).not.toThrow();
  });

  it("sees through a link into the repo and is not fooled by a similar name", () => {
    const link = join(dir, "link");
    symlinkSync(join(REPO_ROOT, "infra"), link, "junction");
    expect(isInside(join(link, "new", "file"), REPO_ROOT)).toBe(true);
    expect(isInside(`${REPO_ROOT}-other`, REPO_ROOT)).toBe(false);
    expect(isInside(join(dir, "..file"), dir)).toBe(true);
  });

  it("a fork launch stays in its folder under results/fork", () => {
    const work = newForkDir();
    const t = forkTarget(work);
    for (const path of [t.keyDir, t.recordFile, t.resultsDir]) expect(isInside(path, work)).toBe(true);
    expect(() => forkTarget(dir)).toThrow(/a fork launch keeps/);
    expect(realTarget(join(dir, "k")).recordFile).toBe(join(REPO_ROOT, "infra", "launch", "deployment.adiri.json"));
  });
});

describe("command-line flags", () => {
  it("refuses unknown, repeated and valueless flags", () => {
    expect(parseFlags(["--amount", "1", "--again"], ["--amount"], ["--again"])).toEqual(new Map([["--amount", "1"], ["--again", ""]]));
    expect(() => parseFlags(["--amont", "1"], ["--amount"])).toThrow(/unknown argument --amont/);
    expect(() => parseFlags(["--amount", "1", "--amount", "2"], ["--amount"])).toThrow(/twice/);
    expect(() => parseFlags(["--amount", "--again"], ["--amount"], ["--again"])).toThrow(/needs a value/);
  });

  it("reads TEL amounts exactly", () => {
    expect(telAmount("--amount", "0.05")).toBe(5n * 10n ** 16n);
    expect(telAmount("--amount", "0.000000000000000001")).toBe(1n);
    for (const bad of [undefined, "", "0", "-1", "1e3", "1,5", "0.0000000000000000001"]) expect(() => telAmount("--amount", bad)).toThrow(/--amount/);
  });

  it("is the real launch unless a fork folder is named", () => {
    expect(targetOf(new Map([["--dir", join(dir, "k")]])).mode).toBe("real");
    expect(targetOf(new Map([["--fork", newForkDir()]])).mode).toBe("fork");
    expect(() => targetOf(new Map([["--fork", newForkDir()], ["--dir", dir]]))).toThrow(/--dir does not go/);
  });
});

describe("the launch keys", () => {
  const keyDir = join(dir, "keys");
  const created = createLaunchKeys(keyDir);

  it("are four different keys in owner-only files", () => {
    expect(readdirSync(keyDir).sort()).toEqual(["compliance.key", "operator.key", "relayer.key", "treasury.key"]);
    expect(new Set(Object.values(created.addresses)).size).toBe(4);
    expect(created.ownerOnly).toBe(true);
    for (const role of LAUNCH_ROLES) {
      expect(addressOf(loadLaunchKey(keyDir, role))).toBe(created.addresses[role]);
      if (process.platform !== "win32") expect(statSync(keyFile(keyDir, role)).mode & 0o077).toBe(0);
    }
  });

  it("are never overwritten, and a partly filled folder gets nothing new", () => {
    const before = readFileSync(keyFile(keyDir, "relayer"), "utf8");
    expect(() => createLaunchKeys(keyDir)).toThrow(/refusing to overwrite/);
    expect(readFileSync(keyFile(keyDir, "relayer"), "utf8")).toBe(before);
    const partial = join(dir, "partial");
    mkdirSync(partial);
    writeFileSync(keyFile(partial, "treasury"), "x");
    expect(() => createLaunchKeys(partial)).toThrow(/treasury\.key/);
    expect(readdirSync(partial)).toEqual(["treasury.key"]);
  });

  it("are printed as addresses only", () => {
    const printed = keygenLines(keyDir, created.addresses, created.ownerOnly).join("\n");
    for (const role of LAUNCH_ROLES) {
      expect(printed).toContain(created.addresses[role]);
      expect(printed).not.toContain(loadLaunchKey(keyDir, role).slice(2));
    }
    expect(printed).toMatch(/needs the relayer key only/);
    expect(keygenLines(keyDir, created.addresses, false).join("\n")).toMatch(/WARNING/);
  });

  it("are refused when the file is damaged or belongs to another launch, without echoing it", () => {
    const damaged = join(dir, "damaged");
    mkdirSync(damaged);
    writeFileSync(keyFile(damaged, "operator"), "0xsecret-text");
    expect(() => loadLaunchKey(damaged, "operator")).toThrow(/does not hold a private key$/);
    expect(() => loadLaunchKey(damaged, "relayer")).toThrow(/no relayer key/);
    expect(() => loadRecordedKey(keyDir, "relayer", addr(9))).toThrow(/belongs to/);
    expect(loadRecordedKey(keyDir, "relayer", created.addresses.relayer)).toBe(loadLaunchKey(keyDir, "relayer"));
  });
});

describe("the deployment record", () => {
  it("survives a round trip and refuses anything it does not know", () => {
    const record = recordOf(roles);
    expect(parseRecord(recordText(record))).toEqual(record);
    const raw = JSON.parse(recordText(record)) as Record<string, unknown>;
    expect(() => parseRecord(JSON.stringify({ ...raw, relayerKey: hash(1) }))).toThrow(/relayerKey/);
    expect(() => parseRecord(JSON.stringify({ ...raw, chainId: ADIRI.chainId + 1 }))).toThrow(/is for chain/);
    expect(() => parseRecord(JSON.stringify({ ...raw, revision: 1 }))).toThrow(/revision 1/);
  });

  it("is read for revisions 2, 3 and 4, and for no other", () => {
    const raw = JSON.parse(recordText(recordOf(roles))) as Record<string, unknown>;
    for (const revision of [2, 3, 4]) expect(parseRecord(JSON.stringify({ ...raw, revision })).revision).toBe(revision);
    for (const revision of [1, 5]) expect(() => parseRecord(JSON.stringify({ ...raw, revision }))).toThrow(new RegExp(`contract revision ${revision}, this code drives revision 4`));
  });

  it("of the live deployment still parses, before the move at revision 2 and after it at revision 3", () => {
    expect(LAUNCH_TOOL_REVISIONS).toContain(parseRecord(readFileSync(join(REPO_ROOT, "infra", "launch", "deployment.adiri.json"), "utf8")).revision);
  });

  it("of revision 2 is kept under its block number when revision 3 is deployed over it", () => {
    const target = targetIn("move");
    writeRecord(target, recordOf(roles, { revision: 2 }));
    writeRecord(target, recordOf(roles, { revision: 3, deploymentBlock: 9_999n }));
    expect(loadRecord(target)).toMatchObject({ revision: 3, deploymentBlock: 9_999n });
    expect(parseRecord(readFileSync(target.recordFile.replace(".json", ".1234.json"), "utf8"))).toMatchObject({ revision: 2, deploymentBlock: 1_234n });
  });

  it("is written twice, blocks a second deployment, and keeps the earlier one on --again", () => {
    const target = targetIn("record");
    expect(() => loadRecord(target)).toThrow(/nothing is deployed/);
    expect(() => assertNotDeployed(target, false)).not.toThrow();
    const files = writeRecord(target, recordOf(roles));
    expect(files).toHaveLength(2);
    expect(readFileSync(files[0] as string, "utf8")).toBe(readFileSync(files[1] as string, "utf8"));
    expect(() => assertNotDeployed(target, false)).toThrow(/already deployed/);
    expect(() => assertNotDeployed(target, true)).not.toThrow();
    writeRecord(target, recordOf(roles, { deploymentBlock: 9_999n }));
    expect(loadRecord(target).deploymentBlock).toBe(9_999n);
    expect(parseRecord(readFileSync(target.recordFile.replace(".json", ".1234.json"), "utf8")).deploymentBlock).toBe(1_234n);
    expect(() => loadRecord({ ...target, mode: "fork" })).toThrow(/records a real deployment/);
  });

  it("gives the table helpers their deployment", () => {
    const d = deploymentOf(recordOf(roles), 1);
    expect(d).toMatchObject({ registry: addr(1), vault: addr(2), ledger: addr(3), relayer: roles.relayer, table: 1, deploymentBlock: 1_234n });
    expect(d.config.handFee).toBe(config.tables[0]!.handFeeWei);
    expect(() => deploymentOf(recordOf(roles), 2)).toThrow(/no table 2/);
  });
});

describe("the read-back of a deployment", () => {
  const record = recordOf(roles);
  const onTable = deploymentOf(record, 1).config;
  const good: OnChainIdentity = {
    complianceSigner: roles.compliance, vaultOperator: roles.operator, vaultRegistry: addr(1), tableVault: addr(3), ledgerOperator: roles.operator, ledgerVault: addr(2), ledgerTreasury: roles.treasury,
    tableCount: 1, flags: { operator: 4, compliance: 4, relayer: 4, treasury: 4 }, tables: { 1: onTable }, blindLevels: { 1: 0 },
  };

  it("accepts the state that was asked for", () => {
    expect(identityProblems(record, good)).toEqual([]);
  });

  it("accepts blinds that the players' votes doubled, and no other blinds", () => {
    const at = (small: bigint, big: bigint, level: number): string[] => identityProblems(record, { ...good, blindLevels: { 1: level }, tables: { 1: { ...onTable, smallBlind: onTable.smallBlind * small, bigBlind: onTable.bigBlind * big } } });
    expect(at(4n, 4n, 2)).toEqual([]);
    expect(at(2n, 2n, 0)).toHaveLength(2);
    expect(at(3n, 3n, 1)).toHaveLength(2);
    expect(at(1n, 2n, 1)).toEqual([expect.stringMatching(/table 1 smallBlind/)]);
  });

  it.each<[string, Partial<OnChainIdentity>, RegExp]>([
    ["another compliance signer", { complianceSigner: addr(99) }, /ComplianceRegistry\.signer/],
    ["another treasury", { ledgerTreasury: addr(99) }, /HandLedger\.treasury/],
    ["no table contract set", { tableVault: zeroAddress }, /PlayerVault\.tableVault/],
    ["a role that is not staff", { flags: { ...good.flags, treasury: 1 } }, /treasury address .* is not flagged as staff/],
    ["another table count", { tableCount: 2 }, /tableCount is 2/],
    ["another relayer on the table", { tables: { 1: { ...onTable, relayer: addr(99) } } }, /table 1 relayer/],
    ["another hand fee on the table", { tables: { 1: { ...onTable, handFee: 1n } } }, /table 1 handFee is 1,/],
  ])("reports %s", (_label, over, message) => {
    const problems = identityProblems(record, { ...good, ...over });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(message);
  });
});

describe("the server's env file", () => {
  const target = targetIn("env");
  // Table 1 has five house bots.
  const { core } = addMissingKeys(target.keyDir, 5);
  const addresses = core as NonNullable<typeof core>;
  writeRecord(target, recordOf(addresses));
  const key = loadLaunchKey(target.keyDir, "relayer");

  it("holds the table values, the faucet's, the network and the preset's RPC, and reads back", () => {
    const out = join(dir, "server.env");
    const lines = writeServerEnv(target, out, config.funding.relayerLowWei, config.funding.faucetClaimWei);
    expect(parseEnvFile(readFileSync(out, "utf8"))).toEqual({
      TELCOIN_NETWORK: "adiri", TABLE_IDS: "1", TABLE_NUMBERS: "", HAND_LEDGER_ADDRESS: addr(3), PLAYER_VAULT_ADDRESS: addr(2), COMPLIANCE_REGISTRY_ADDRESS: addr(1),
      RELAYER_PRIVATE_KEY: key, TABLE_RPC_URL: rpcUrlFor("real"), RELAYER_MIN_BALANCE_WEI: String(config.funding.relayerLowWei),
      FAUCET_PRIVATE_KEY: loadLaunchKey(target.keyDir, "faucet"), FAUCET_CLAIM_WEI: "1000000000000000000",
      HOUSE_BOTS: `1:${[1, 2, 3, 4, 5].map((n) => addressOf(loadLaunchKey(target.keyDir, `bot-${n}`))).join(",")}`,
      WS_MAX_CONNECTIONS_PER_IP: "25",
    });
    expect(lines.join("\n")).not.toContain(key.slice(2));
    expect(() => writeServerEnv(target, out, 1n)).toThrow(/refusing to overwrite/);
  });

  it("is refused for a deployment of revision 2, and written for one of revision 3, the live one", () => {
    const earlier: LaunchTarget = { ...target, recordFile: join(dir, "env-earlier", "deployment.adiri.json"), resultsDir: join(dir, "env-earlier", "results") };
    writeRecord(earlier, recordOf(addresses, { revision: 2 }));
    const refused = join(dir, "refused.env");
    const message = /contract revision 2.*revision 4's rules.*must not be pointed at these contracts.*docs\/LAUNCH\.md section 9a/;
    expect(() => writeServerEnv(earlier, refused, 1n)).toThrow(message);
    expect(() => writeEnvFiles(earlier, { botsOut: refused, apiOrigin: "https://api.example.test", webOrigin: "https://example.test" }, 1n)).toThrow(message);
    expect(existsSync(refused)).toBe(false);

    const current: LaunchTarget = { ...target, recordFile: join(dir, "env-current", "deployment.adiri.json"), resultsDir: join(dir, "env-current", "results") };
    writeRecord(current, recordOf(addresses, { revision: 3 }));
    const written = join(dir, "current.env");
    writeServerEnv(current, written, 1n);
    expect(existsSync(written)).toBe(true);
  });

  it("holds no other launch key", () => {
    const text = envFileText(serverSettings(loadRecord(target), key, 1n, { faucetKey: loadLaunchKey(target.keyDir, "faucet"), bots: [] }));
    for (const role of ["operator", "compliance", "treasury"] as const) expect(text).not.toContain(loadLaunchKey(target.keyDir, role).slice(2));
  });

  it("is never written inside the repo", () => {
    const inside = join(REPO_ROOT, "infra", "server.env");
    expect(() => writeServerEnv(target, inside, 1n)).toThrow(/inside the repo/);
    expect(existsSync(inside)).toBe(false);
  });
});

describe("the status", () => {
  const record = recordOf(roles);
  // Seats with 40 and 50, a hand with 7 committed and 2 of fees held, 3 unswept, 4 unclaimed: 106 in the ledger, 30 in the lobbies.
  const status: LaunchStatus = {
    block: 5_000n, paused: false, balances: { operator: 1n, compliance: 1n, relayer: 10n, treasury: 0n }, ledgerBalance: 106n, vaultBalance: 30n,
    lobbies: [{ owner: addr(21), lobby: 30n }, { owner: addr(22), lobby: 0n }], identity: [],
    tables: [{ id: 1, openHand: 77n, phase: 4, committed: 7n, heldFees: 2n, unswept: 3n, unclaimedFees: 4n, seats: [{ seat: 0, owner: addr(21), stack: 40n, leaving: false }, { seat: 3, owner: addr(22), stack: 50n, leaving: true }] }],
  };

  it("adds up everything the ledger owes, over all tables", () => {
    expect(ledgerOwes(status)).toBe(106n);
    expect(ledgerOwes({ tables: [...status.tables, ...status.tables] })).toBe(212n);
    expect(statusProblems(status)).toEqual([]);
  });

  it("reports one missing wei in either contract, and a surplus as such", () => {
    expect(statusProblems({ ...status, ledgerBalance: 105n })[0]).toMatch(/HandLedger holds 105 wei.*1 wei are MISSING/);
    expect(statusProblems({ ...status, vaultBalance: 29n })[0]).toMatch(/PlayerVault holds 29 wei.*1 wei are MISSING/);
    expect(statusProblems({ ...status, vaultBalance: 31n })[0]).toMatch(/1 wei more than it owes/);
    expect(statusProblems({ ...status, identity: ["x is wrong"] })).toEqual(["x is wrong"]);
  });

  it("prints the open hand, the seats, the pause and the low mark", () => {
    const text = (s: LaunchStatus, low: bigint): string => statusLines(record, s, low).join("\n");
    expect(text(status, 10n)).toMatch(/hand 77 is open, phase Betting/);
    expect(text(status, 10n)).toMatch(/seat 3: .*, leaving/);
    expect(text(status, 10n)).not.toMatch(/ LOW /);
    expect(text(status, 11n)).toMatch(/relayer .* LOW /);
    expect(text({ ...status, paused: true }, 1n)).toMatch(/money-in is PAUSED/);
    expect(text({ ...status, vaultBalance: 29n }, 1n)).toMatch(/1 PROBLEM\(S\)/);
  });
});

describe("the operator commands' rules", () => {
  it("reads flag names", () => {
    expect(parseFlagNames("none")).toBe(0);
    expect(parseFlagNames("sanctioned,blocked-region,staff")).toBe(7);
    expect(parseFlagNames("staff,staff")).toBe(4);
    for (const bad of ["", "vip", "none,staff", "toString"]) expect(() => parseFlagNames(bad)).toThrow(/unknown flag/);
    expect([0, 3, 4].map(flagNames)).toEqual(["none", "sanctioned,blocked-region", "staff"]);
  });

  it("keeps the launch's own addresses flagged as staff", () => {
    expect(flagRefusal(roles, roles.relayer, 0)).toMatch(/relayer and must stay flagged/);
    expect(flagRefusal(roles, roles.relayer, 5)).toBeNull();
    expect(flagRefusal(roles, addr(50), 0)).toBeNull();
  });

  it("sweeps only with the server stopped, nothing pending and no hand open", () => {
    const ok = { serverStopped: true, mined: 5, pending: 5, openHands: [] };
    expect(sweepRefusal(ok)).toBeNull();
    expect(sweepRefusal({ ...ok, serverStopped: false })).toMatch(/--server-stopped/);
    expect(sweepRefusal({ ...ok, pending: 7 })).toMatch(/2 transaction\(s\) waiting/);
    expect(sweepRefusal({ ...ok, openHands: [{ table: 1, hand: 9n }] })).toMatch(/hand 9 open/);
  });
});
