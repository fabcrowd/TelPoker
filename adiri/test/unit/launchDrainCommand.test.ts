// The refusals where launch:drain wires them in. The chain is a fake that only answers reads, and every run is a dry run,
// so a missing refusal shows as a run that resolves.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, type Address, type PublicClient } from "viem";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { botCount, configHash, loadLaunchConfig }from "../../src/launch/config.js";
import { drain } from "../../src/launch/drain.js";
import type { DrainOptions } from "../../src/launch/drainPlan.js";
import { addMissingKeys, createLaunchKeys, type LaunchAddresses } from "../../src/launch/keys.js";
import { LAUNCH_CONFIG_FILE, type LaunchTarget } from "../../src/launch/paths.js";
import { recordText, type LaunchRecord } from "../../src/launch/record.js";
import { ADIRI } from "../../src/network.js";

const dir = mkdtempSync(join(tmpdir(), "adiri-drain-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const addr = (n: number): Address => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
const target: LaunchTarget = { mode: "fork", keyDir: join(dir, "keys"), recordFile: join(dir, "deployment.adiri.json"), resultsDir: join(dir, "results") };
const otherKeys: LaunchTarget = { ...target, keyDir: join(dir, "other-keys") };
const options: DrainOptions = { returnTo: addr(0xabc), groups: ["faucet", "bots"], dryRun: true };

let roles: LaunchAddresses;
beforeAll(() => {
  roles = createLaunchKeys(target.keyDir).addresses;
  addMissingKeys(target.keyDir, botCount(config));
  createLaunchKeys(otherKeys.keyDir);
  addMissingKeys(otherKeys.keyDir, botCount(config));
  const record: LaunchRecord = {
    network: "adiri", mode: "fork", chainId: ADIRI.chainId, revision: 2, configHash: configHash(config), deployedAt: "2026-12-23T12:00:00.000Z", deploymentBlock: 1n,
    contracts: { registry: addr(1), vault: addr(2), ledger: addr(3) }, roles, tables: config.tables.map((t, i) => ({ id: i + 1, config: t })),
    transactions: [],
  };
  writeFileSync(target.recordFile, recordText(record));
}, 60_000);

/** `openHand` is the hand open at table 2, 0 for none. */
function chain(over: { chainId?: number; openHand?: bigint } = {}): PublicClient {
  const reads: Record<string, (args: readonly unknown[]) => unknown> = {
    lobbyBalance: () => 0n,
    seatOfOwner: () => [false, 0],
    openHandOf: (args) => (args[0] === 2 ? (over.openHand ?? 0n) : 0n),
  };
  const fake = {
    getChainId: async () => over.chainId ?? ADIRI.chainId,
    getTransactionCount: async () => 0,
    getBalance: async () => 10n ** 15n,
    getBlock: async () => ({ baseFeePerGas: 7n }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    readContract: async ({ functionName, args }: { functionName: string; args: readonly unknown[] }) => reads[functionName]?.(args),
  };
  return fake as unknown as PublicClient;
}

const run = (over: Partial<DrainOptions> = {}, client: PublicClient = chain(), from: LaunchTarget = target): Promise<boolean> =>
  drain(from, { ...options, ...over }, "", () => undefined, client);

describe("launch:drain refuses before anything is sent", () => {
  it("goes through on a sound setup, so that each refusal below is its own", async () => {
    await expect(run()).resolves.toBe(true);
  });

  it("a key folder of another deployment", async () => {
    await expect(run({}, chain(), otherKeys)).rejects.toThrow(/but the deployment's relayer is/);
  });

  it("a return address that is a contract of the deployment", async () => {
    await expect(run({ returnTo: addr(2) })).rejects.toThrow(/is a contract of this deployment\. Nothing was sent/);
  });

  it("an RPC of another chain", async () => {
    await expect(run({}, chain({ chainId: 1 }))).rejects.toThrow(/the RPC reports chain 1.*Nothing was sent/);
  });

  it("a hand open at a bot's table", async () => {
    await expect(run({}, chain({ openHand: 5n }))).rejects.toThrow(/table 2 has hand 5 open.*Nothing was sent/);
  });
});
