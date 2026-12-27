// launch:recycle-rake: the treasury's TEL goes to the faucet account. The amount and the target are pure; no test reaches a chain.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { addMissingKeys, loadLaunchKey } from "../../src/launch/keys.js";
import { recycleAmount, recycleRake, recycleRefusal } from "../../src/launch/operate.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-recycle-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const addr = (n: number): Address => `0x${String(n).padStart(40, "0")}`;
const roles = { operator: addr(11), compliance: addr(12), relayer: addr(13), treasury: addr(14) };

describe("the amount that is recycled", () => {
  it("is the balance less the transfer's own gas", () => {
    expect(recycleAmount(1_000_000n, 10n)).toBe(1_000_000n - 210_000n);
  });

  it.each([0n, 209_999n, 210_000n])("is nothing for an account that holds %s wei and cannot pay more than the gas", (balance) => {
    expect(recycleAmount(balance, 10n)).toBe(0n);
  });
});

describe("the target of the recycled rake", () => {
  const faucet = addr(31);

  it("is the faucet's address, which the vault names as its sponsor or does not name yet", () => {
    expect(recycleRefusal(faucet, faucet)).toBeNull();
    expect(recycleRefusal(faucet, zeroAddress)).toBeNull();
    // A vault before revision 4 has no sponsor to compare with.
    expect(recycleRefusal(faucet, null)).toBeNull();
  });

  it("is refused when the vault's sponsor is another account than the faucet key's", () => {
    expect(recycleRefusal(faucet, addr(32))).toMatch(new RegExp(`sponsor is ${addr(32)}.*faucet key's address is ${faucet}.*Nothing was sent`));
  });

  it("is never taken from a treasury key that is not the deployment's", async () => {
    const target: LaunchTarget = { mode: "real", keyDir: join(dir, "keys"), recordFile: join(dir, "deployment.adiri.json"), resultsDir: join(dir, "results") };
    addMissingKeys(target.keyDir, 0);
    const record: LaunchRecord = {
      network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 3, configHash: configHash(config), deployedAt: "2026-12-26T12:00:00.000Z", deploymentBlock: 1_234n,
      contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.slice(0, 1).map((t, i) => ({ id: i + 1, config: t })), transactions: [],
    };
    writeRecord(target, record);
    const printed: string[] = [];
    await expect(recycleRake(target, true, (line) => void printed.push(line))).rejects.toThrow(/treasury key .* belongs to/);
    expect(printed.join("\n")).not.toContain(loadLaunchKey(target.keyDir, "treasury").slice(2));
  });
});
