// launch:recycle-rake: the treasury's TEL goes to the faucet account. The amount and the target are pure; no test reaches a chain.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";
import { afterAll, describe, expect, it } from "vitest";
import { configHash, loadLaunchConfig } from "../../src/launch/config.js";
import { addMissingKeys, loadLaunchKey } from "../../src/launch/keys.js";
import { recycleAmount, recycleRake, recycleRefusal, sweepRefusal, type RecycleChain } from "../../src/launch/operate.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { writeRecord, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";
import { addressOf } from "../../src/table/keys.js";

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

describe("launch:recycle-rake against a fake chain", () => {
  const MAX_FEE = 10n;
  const GAS_WEI = 21_000n * MAX_FEE;
  const setup = (name: string, treasuryWei: bigint, sponsorOf?: (faucet: Address) => Address) => {
    const target: LaunchTarget = { mode: "real", keyDir: join(dir, name, "keys"), recordFile: join(dir, name, "deployment.adiri.json"), resultsDir: join(dir, name, "results") };
    const { core } = addMissingKeys(target.keyDir, 0);
    writeRecord(target, {
      network: "adiri", mode: "real", chainId: ADIRI.chainId, revision: 4, configHash: configHash(config), deployedAt: "2026-12-26T12:00:00.000Z", deploymentBlock: 1_234n,
      contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles: core!, tables: config.tables.slice(0, 1).map((t, i) => ({ id: i + 1, config: t })), transactions: [],
    });
    const faucet = addressOf(loadLaunchKey(target.keyDir, "faucet"));
    const sent: [Address, bigint][] = [];
    const wallets = new Map<Address, bigint>([[core!.treasury, treasuryWei], [faucet, 5n]]);
    const chain: RecycleChain = {
      balance: async (address) => wallets.get(address) ?? 0n,
      sponsor: async () => sponsorOf?.(faucet) ?? faucet,
      maxFeePerGas: async () => MAX_FEE,
      send: async (to, wei) => {
        sent.push([to, wei]);
        wallets.set(core!.treasury, wallets.get(core!.treasury)! - wei - GAS_WEI);
        wallets.set(to, (wallets.get(to) ?? 0n) + wei);
        return { hash: "0xabc", blockNumber: 9n };
      },
    };
    const printed: string[] = [];
    const run = (dryRun: boolean): Promise<void> => recycleRake(target, dryRun, (line) => void printed.push(line), async () => chain);
    return { run, sent, faucet, printed };
  };

  it("sends the balance less the gas to the faucet, once: a second run right after sends nothing", async () => {
    const { run, sent, faucet, printed } = setup("send", 10n ** 18n);
    await run(false);
    expect(sent).toEqual([[faucet, 10n ** 18n - GAS_WEI]]);
    await run(false);
    expect(sent).toHaveLength(1);
    expect(printed.at(-1)).toMatch(/does not cover the gas.*Nothing was sent/);
  });

  it("sends nothing in a dry run, and says what it would send", async () => {
    const { run, sent, printed } = setup("dry", 10n ** 18n);
    await run(true);
    expect(sent).toEqual([]);
    expect(printed.at(-1)).toMatch(/Would send .* chips\).*Dry run: nothing was sent/);
  });

  it("sends nothing when the vault's sponsor is not the faucet", async () => {
    const { run, sent } = setup("refused", 10n ** 18n, () => addr(32));
    await expect(run(false)).rejects.toThrow(/sponsor is .*Nothing was sent/);
    expect(sent).toEqual([]);
  });
});

describe("launch:sweep with an open hand at a table the server may not serve", () => {
  const state = { serverStopped: true, mined: 5, pending: 5 };

  it("says how to put a replaced table back into the settings", () => {
    const text = sweepRefusal({ ...state, openHands: [{ table: 1, hand: 9n, replacedBy: 11 }] });
    expect(text).toMatch(/table 1 has hand 9 open/);
    expect(text).toMatch(/add 1 to TABLE_IDS.*take 11 out of TABLE_IDS, TABLE_NUMBERS and HOUSE_BOTS.*Nothing was sent/);
  });

  it("says how for a closed table too", () => {
    expect(sweepRefusal({ ...state, openHands: [{ table: 4, hand: 9n, closed: true }] })).toMatch(/TABLE_IDS does not name table 4.*"closed".*launch:env.*Nothing was sent/);
  });
});
