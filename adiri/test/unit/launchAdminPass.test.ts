import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, zeroAddress, type Address, type Hex } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import {
  adminPassFile, adminPassStatus, deployAdminPass, loadAdminPass, parseAdminPass, type AdminPassChain, type AdminPassRecord,
} from "../../src/launch/adminPass.js";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { parseEnvFile, writeServerEnv } from "../../src/launch/envFile.js";
import { addMissingKeys, createLaunchKeys, LAUNCH_ROLES, loadLaunchKey, type KeyName } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";
import { DEPLOYMENT_REVISION } from "../../src/table/deployFile.js";
import { addressOf } from "../../src/table/keys.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-admin-pass-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const hash = (n: number): Hex => `0x${String(n).padStart(64, "0")}`;
const ISSUER = getAddress("0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");
const PASS = addr(77);

const keyDir = join(dir, "keys");
createLaunchKeys(keyDir);
addMissingKeys(keyDir, 5);
const KEY_NAMES: KeyName[] = [...LAUNCH_ROLES, "faucet", "gifts", "bot-1", "bot-2", "bot-3", "bot-4", "bot-5"];

const targetIn = (name: string): LaunchTarget => ({ mode: "real", keyDir, recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") });

function fakeChain(over: { issuer?: Address; passOfIssuer?: bigint; holders?: Address[] } = {}): AdminPassChain & { deployed: Address[] } {
  const deployed: Address[] = [];
  return {
    deployed,
    deploy: async (_key, issuer) => {
      deployed.push(issuer);
      return { address: PASS, blockNumber: 4_321n, hash: hash(9) };
    },
    readDeployed: async (_address, issuer) => ({ issuer: over.issuer ?? issuer, passOfIssuer: over.passOfIssuer ?? 1n }),
    readHolders: async () => ({ issuer: over.issuer ?? ISSUER, holders: over.holders ?? [ISSUER] }),
  };
}

const lines: string[] = [];
const print = (line: string): void => void lines.push(line);
const options = { issuer: ISSUER as string, dryRun: false, replace: false };

describe("the issuer of the admin pass", () => {
  it.each<[string, string, RegExp]>([
    ["text that is no address", "0x1234", /is not an address/],
    ["a wrong checksum", "0xAbCdefabcdefabcdefabcdefabcdefabcdefabcd", /is not an address/],
    ["the zero address", zeroAddress, /zero address/],
  ])("refuses %s", async (_label, issuer, message) => {
    const chain = fakeChain();
    const target = targetIn("refused");
    await expect(deployAdminPass(target, { ...options, issuer }, print, chain)).rejects.toThrow(message);
    expect(chain.deployed).toEqual([]);
    expect(existsSync(adminPassFile(target))).toBe(false);
  });

  it.each(KEY_NAMES)("refuses the address of the %s key", async (name) => {
    const chain = fakeChain();
    const issuer = addressOf(loadLaunchKey(keyDir, name)).toLowerCase();
    await expect(deployAdminPass(targetIn("refused"), { ...options, issuer }, print, chain)).rejects.toThrow(new RegExp(`${name} key.*a wallet you hold, not a key on the server`));
    expect(chain.deployed).toEqual([]);
  });

  it("takes a lower-case address and records it checksummed", async () => {
    const record = await deployAdminPass(targetIn("lower"), { ...options, issuer: ISSUER.toLowerCase() }, print, fakeChain());
    expect(record?.issuer).toBe(ISSUER);
  });
});

describe("the issuer against the deployment records, when a key file is gone", () => {
  const roles = { operator: addr(11), compliance: addr(12), relayer: ISSUER, treasury: addr(14) };
  const recordText = JSON.stringify({ roles });

  it.each<[string, string, string]>([
    ["the deployment record", "recorded", "deployment.adiri.json"],
    ["a kept earlier record", "recorded-earlier", "deployment.adiri.1234.json"],
  ])("refuses the relayer that %s names", async (_label, name, file) => {
    const keys = join(dir, name, "keys");
    createLaunchKeys(keys);
    rmSync(join(keys, "relayer.key"));
    const target = { ...targetIn(name), keyDir: keys };
    writeFileSync(join(dir, name, file), recordText);
    const chain = fakeChain();
    await expect(deployAdminPass(target, { ...options, issuer: ISSUER.toLowerCase() }, print, chain)).rejects.toThrow(/relayer.*a wallet you hold, not a key on the server/);
    expect(chain.deployed).toEqual([]);
    expect(existsSync(adminPassFile(target))).toBe(false);
  });
});

describe("launch:admin-pass", () => {
  it("writes no record when the deployment throws", async () => {
    const target = targetIn("thrown");
    const chain: AdminPassChain = { ...fakeChain(), deploy: async () => Promise.reject(new Error("no receipt")) };
    await expect(deployAdminPass(target, options, print, chain)).rejects.toThrow("no receipt");
    expect(existsSync(adminPassFile(target))).toBe(false);
  });

  it("sends nothing and writes nothing on a dry run", async () => {
    const chain = fakeChain();
    const target = targetIn("dry");
    lines.length = 0;
    await expect(deployAdminPass(target, { ...options, dryRun: true }, print, chain)).resolves.toBeNull();
    expect(chain.deployed).toEqual([]);
    expect(existsSync(adminPassFile(target))).toBe(false);
    expect(lines.join("\n")).toContain(ISSUER);
    expect(lines.join("\n")).toContain("Dry run: nothing was sent and nothing was written.");
  });

  it("deploys and writes the record beside the deployment record", async () => {
    const target = targetIn("deployed");
    const record = await deployAdminPass(target, options, print, fakeChain());
    expect(adminPassFile(target)).toBe(join(dir, "deployed", "admin-pass.adiri.json"));
    expect(loadAdminPass(target)).toEqual(record);
    expect(record).toEqual({
      network: "adiri", mode: "real", chainId: ADIRI.chainId, address: PASS, issuer: ISSUER,
      deployedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) as string, deploymentBlock: 4_321n, transactionHash: hash(9),
    });
    expect(existsSync(target.recordFile)).toBe(false);
  });

  it("refuses a second pass contract unless --replace is given", async () => {
    const target = targetIn("twice");
    await deployAdminPass(target, options, print, fakeChain());
    const before = readFileSync(adminPassFile(target), "utf8");
    const chain = fakeChain();
    await expect(deployAdminPass(target, options, print, chain)).rejects.toThrow(/--replace.*passes of the old contract stop working once the dashboard is given the new address/);
    await expect(deployAdminPass(target, { ...options, dryRun: true }, print, chain)).rejects.toThrow(/--replace/);
    expect(chain.deployed).toEqual([]);
    expect(readFileSync(adminPassFile(target), "utf8")).toBe(before);

    lines.length = 0;
    await deployAdminPass(target, { ...options, replace: true }, print, chain);
    expect(chain.deployed).toEqual([ISSUER]);
    expect(lines.join("\n")).toContain("stop working");
  });

  it.each<[string, Parameters<typeof fakeChain>[0]]>([
    ["another issuer", { issuer: addr(5) }],
    ["no pass 1 for the issuer", { passOfIssuer: 0n }],
  ])("fails loudly and writes no record when the chain reads back %s", async (label, over) => {
    const target = targetIn(label);
    await expect(deployAdminPass(target, options, print, fakeChain(over))).rejects.toThrow(/read back.*no record was written/s);
    expect(existsSync(adminPassFile(target))).toBe(false);
  });

  it("prints the issuer and the holders", async () => {
    const target = targetIn("status");
    await deployAdminPass(target, options, print, fakeChain());
    lines.length = 0;
    await adminPassStatus(target, print, fakeChain({ holders: [ISSUER, addr(6)] }));
    const text = lines.join("\n");
    for (const value of [PASS, ISSUER, addr(6)]) expect(text).toContain(value);
  });

  it("says that there is no record", async () => {
    await expect(adminPassStatus(targetIn("none"), print, fakeChain())).rejects.toThrow(/no admin pass/);
  });
});

const record: AdminPassRecord = {
  network: "adiri", mode: "real", chainId: ADIRI.chainId, address: PASS, issuer: ISSUER, deployedAt: "2026-12-24T12:00:00.000Z", deploymentBlock: 4_321n, transactionHash: hash(9),
};
const recordJson = (over: Record<string, unknown> = {}): string => JSON.stringify({ ...record, deploymentBlock: "4321", ...over });

describe("the admin pass record", () => {
  it("reads a good one", () => {
    expect(parseAdminPass(recordJson())).toEqual(record);
  });

  it.each<[string, Record<string, unknown>, RegExp]>([
    ["a bad address", { address: "0x12" }, /not an address/],
    ["a bad issuer", { issuer: "nobody" }, /not an address/],
    ["an unknown key", { extra: 1 }, /extra/],
    ["another chain", { chainId: 1 }, /chain 1/],
  ])("refuses %s", (_label, over, message) => {
    expect(() => parseAdminPass(recordJson(over))).toThrow(message);
  });

  it("refuses the record of another mode", () => {
    const target = targetIn("mode");
    mkdirSync(join(dir, "mode"), { recursive: true });
    writeFileSync(adminPassFile(target), recordJson({ mode: "fork" }));
    expect(() => loadAdminPass(target)).toThrow(/records a fork/);
  });
});

describe("the server's env file", () => {
  const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
  const roles = Object.fromEntries(LAUNCH_ROLES.map((r) => [r, addressOf(loadLaunchKey(keyDir, r))])) as LaunchRecord["roles"];
  const deployment: LaunchRecord = {
    network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: DEPLOYMENT_REVISION, configHash: configHash(config), deployedAt: "2026-12-22T12:00:00.000Z", deploymentBlock: 1_234n,
    contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.slice(0, 1).map((t, i) => ({ id: i + 1, config: t })),
    transactions: [{ kind: "createTable", hash: hash(7) }],
  };
  const envOf = (name: string, withPass: boolean): Record<string, string> => {
    const target = targetIn(name);
    writeRecord(target, deployment);
    if (withPass) writeFileSync(adminPassFile(target), recordJson());
    const out = join(dir, `${name}.env`);
    writeServerEnv(target, out, 1n);
    return parseEnvFile(readFileSync(out, "utf8"));
  };

  it("names the admin pass when it is recorded", () => {
    expect(envOf("env-with", true).ADMIN_PASS_ADDRESS).toBe(PASS);
  });

  it("has no line for it otherwise", () => {
    expect(Object.keys(envOf("env-without", false))).not.toContain("ADMIN_PASS_ADDRESS");
  });
});
