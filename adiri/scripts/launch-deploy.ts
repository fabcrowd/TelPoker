import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { parseFlags, TARGET_FLAGS, targetOf } from "../src/launch/args.js";
import { closedTables, loadLaunchConfig, operatorNeedWei } from "../src/launch/config.js";
import { addMissingKeys, keyFile, type LaunchAddresses } from "../src/launch/keys.js";
import { forkTarget, LAUNCH_CONFIG_FILE, newForkDir, type LaunchTarget } from "../src/launch/paths.js";
import { forgeBuild, startFork } from "../src/table/anvil.js";

// Deploys the launch: launch-deploy.ts real [--dir <key folder>] [--again]
// On a fork of its own that is gone afterwards: launch-deploy.ts fork
// On an anvil fork that is already running: launch-deploy.ts real --fork <folder> (the rehearsal does this)
const print = (line: string): void => void process.stdout.write(`${line}\n`);

async function main(): Promise<void> {
  const [kind, ...rest] = process.argv.slice(2);
  if (kind !== "real" && kind !== "fork") throw new Error("usage: launch-deploy.ts real|fork [--dir <key folder>] [--again]");
  const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
  await forgeBuild();
  // Imported after the build: they read the contract artifacts.
  const { deployLaunch } = await import("../src/launch/deploy.js");
  const { setSponsor } = await import("../src/launch/operate.js");
  /** The last step of a deployment, repeatable with `launch:sponsor`. The record is written by then. */
  const sponsor = async (target: LaunchTarget): Promise<void> => {
    if (!existsSync(keyFile(target.keyDir, "faucet"))) return print("No faucet key, so the vault has no sponsor yet: npm run launch:keygen, then npm run launch:sponsor");
    await setSponsor(target, false, print).catch((error: unknown) => {
      throw new Error(`the contracts are deployed and recorded, but the sponsor is not set (run npm run launch:sponsor): ${error instanceof Error ? error.message : String(error)}`);
    });
  };
  if (kind === "real") {
    const flags = parseFlags(rest, TARGET_FLAGS, ["--again"]);
    const target = targetOf(flags);
    await deployLaunch(target, config, flags.has("--again"), print);
    await sponsor(target);
    return;
  }
  parseFlags(rest, []);
  const { helperWallets, readStatus, statusLines, statusProblems } = await import("../src/launch/status.js");
  const { forkTestClient, transportFor } = await import("../src/table/chain.js");
  const { createReadClient } = await import("../src/client.js");
  const target: LaunchTarget = forkTarget(newForkDir());
  let anvil: ChildProcess | undefined;
  try {
    anvil = await startFork();
    const addresses = addMissingKeys(target.keyDir, 0).core as LaunchAddresses;
    await forkTestClient().setBalance({ address: addresses.operator, value: operatorNeedWei(config) });
    const record = await deployLaunch(target, config, false, print);
    await sponsor(target);
    const status = await readStatus(createReadClient("fork", transportFor("fork")), record, undefined, helperWallets(target.keyDir, record));
    for (const line of statusLines(record, status, config.funding.relayerLowWei, closedTables(config))) print(line);
    if (statusProblems(status).length > 0) throw new Error("the fresh deployment has problems");
    print("LAUNCH deploy fork: PASS (the fork is stopped now; nothing was sent to the real chain)");
  } finally {
    anvil?.kill();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "deployment failed"}\n`);
  process.exitCode = 1;
});
