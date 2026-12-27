import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { parseEnvFile, writeEnvFiles, writeServerEnv } from "../../src/launch/envFile.js";
import { addMissingKeys } from "../../src/launch/keys.js";
import { setSponsor } from "../../src/launch/operate.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { statusLines, type LaunchStatus } from "../../src/launch/status.js";
import { ADIRI } from "../../src/network.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-sponsor-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };
const recordOf = (over: Partial<LaunchRecord> = {}): LaunchRecord => ({
  network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 4, configHash: configHash(config), deployedAt: "2026-12-26T12:00:00.000Z", deploymentBlock: 1_234n,
  contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.slice(0, 1).map((t, i) => ({ id: i + 1, config: t })),
  transactions: [], ...over,
});
const targetIn = (name: string): LaunchTarget => ({ mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") });

describe("launch:sponsor", () => {
  it.each([true, false])("says that a revision 3 vault has no sponsor(), before it reads a key or the chain (dry run %s)", async (dryRun) => {
    const target = targetIn(`rev3-${String(dryRun)}`);
    writeRecord(target, recordOf({ revision: 3 }));
    const printed: string[] = [];
    await expect(setSponsor(target, dryRun, (line) => void printed.push(line))).rejects.toThrow(/contract revision 3.*no sponsor\(\).*Nothing was sent/);
    expect(existsSync(target.keyDir)).toBe(false);
  });
});

describe("the sponsor in launch:status", () => {
  const faucet = addr(31);
  const status = (over: Partial<LaunchStatus>): LaunchStatus => ({
    block: 5_000n, paused: false, balances: { operator: 1n, compliance: 1n, relayer: 10n, treasury: 0n }, ledgerBalance: 0n, vaultBalance: 0n,
    lobbies: [], identity: [], tables: [], faucet: { address: faucet, balance: 10n ** 18n }, ...over,
  });
  const line = (over: Partial<LaunchStatus>): string => statusLines(recordOf(), status(over), 0n).filter((l) => l.startsWith("  sponsor")).join("\n");

  it("shows the sponsor and whether it is the faucet's address, beside the faucet's balance", () => {
    expect(line({ sponsor: faucet })).toBe(`  sponsor    ${faucet} is the faucet's address`);
    expect(statusLines(recordOf(), status({ sponsor: faucet }), 0n)).toContain(`  faucet     ${faucet} holds 1 TEL`);
  });

  it("says when it is another address, not set, or cannot be compared", () => {
    expect(line({ sponsor: addr(32) })).toBe(`  sponsor    ${addr(32)} is NOT the faucet's address ${faucet}: npm run launch:sponsor`);
    expect(line({ sponsor: zeroAddress })).toBe("  sponsor    not set, so a claim pays the wallet only: npm run launch:sponsor");
    expect(line({ sponsor: addr(32), faucet: { address: null, balance: 0n } })).toBe(`  sponsor    ${addr(32)} (the key folder has no faucet key to compare it with)`);
  });

  it("says plainly that a revision 3 vault has none", () => {
    expect(line({ sponsor: null })).toBe("  sponsor    none: this contract revision has no sponsored claim (docs/LAUNCH.md section 9a)");
  });
});

describe("FAUCET_TO_WALLET_WEI in launch:env", () => {
  const target = targetIn("env");
  const { core } = addMissingKeys(target.keyDir, 5);
  writeRecord(target, recordOf({ roles: core as NonNullable<typeof core> }));
  const claim = 10n ** 18n;

  it("is written only when the operator passes a value", () => {
    const without = join(dir, "without.env");
    writeServerEnv(target, without, 1n, claim);
    expect(parseEnvFile(readFileSync(without, "utf8"))).not.toHaveProperty("FAUCET_TO_WALLET_WEI");

    const set = join(dir, "set.env");
    writeEnvFiles(target, { out: set }, 1n, claim, 2n * 10n ** 16n);
    expect(parseEnvFile(readFileSync(set, "utf8")).FAUCET_TO_WALLET_WEI).toBe("20000000000000000");
  });

  it("is refused when the server would refuse it, and nothing is written", () => {
    const out = join(dir, "refused.env");
    expect(() => writeEnvFiles(target, { out }, 1n, claim, claim)).toThrow(/below the claim amount/);
    expect(existsSync(out)).toBe(false);
  });
});
