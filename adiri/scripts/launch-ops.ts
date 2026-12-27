import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createReadClient } from "../src/client.js";
import { parseFlags, TARGET_FLAGS, targetOf, telAmount } from "../src/launch/args.js";
import { closedTables, loadLaunchConfig } from "../src/launch/config.js";
import { fromCaller, LAUNCH_CONFIG_FILE } from "../src/launch/paths.js";
import { loadRecord } from "../src/launch/record.js";
import { forgeBuild } from "../src/table/anvil.js";

// The operator commands of a deployed launch: launch-ops.ts <command> [flags]. Real chain unless --fork <folder> is given.
const COMMANDS = ["status", "env", "add-tables", "fund-operator", "fund-relayer", "fund-faucet", "fund-gifts", "fund-bots", "sponsor", "pause", "unpause", "flag", "sweep", "recycle-rake", "drain", "clear-seats"] as const;
type Command = (typeof COMMANDS)[number];
const VALUE_FLAGS: Record<Command, readonly string[]> = {
  status: [], env: ["--out", "--bots-out", "--api-origin", "--web-origin", "--to-wallet"], sponsor: [],"add-tables": [], "fund-operator": ["--amount"], "fund-relayer": ["--amount"],
  "fund-faucet": ["--amount"], "fund-gifts": ["--amount"], "fund-bots": ["--amount"], pause: [], unpause: [], flag: ["--address", "--flags"], sweep: [], "recycle-rake": [], drain: ["--return-to", "--keys"],
  "clear-seats": ["--record", "--max-wait-minutes"],
};
const BARE_FLAGS: Partial<Record<Command, readonly string[]>> = {
  env: ["--replaced-checked"], "add-tables": ["--dry-run"], sponsor: ["--dry-run"], sweep: ["--server-stopped"],
  "recycle-rake": ["--dry-run"],
  drain: ["--server-stopped", "--bots-stopped", "--admin-stopped", "--dry-run", "--help"],
  "clear-seats": ["--server-stopped", "--dry-run", "--help"],
};
const ARTIFACT = fileURLToPath(new URL("../../contracts/out/HandLedger.sol/HandLedger.json", import.meta.url));

const print = (line: string): void => void process.stdout.write(`${line}\n`);

function required(flags: ReadonlyMap<string, string>, name: string): string {
  const value = flags.get(name);
  if (value === undefined) throw new Error(`${name} is needed`);
  return value;
}

async function main(): Promise<number> {
  const [name, ...rest] = process.argv.slice(2);
  const command = COMMANDS.find((c) => c === name);
  if (command === undefined) throw new Error(`usage: launch-ops.ts ${COMMANDS.join("|")}`);
  const flags = parseFlags(rest, [...TARGET_FLAGS, ...VALUE_FLAGS[command]], BARE_FLAGS[command] ?? []);
  // Before targetOf: this command also takes --dir on a fork.
  if (command === "clear-seats") {
    const { CLEAR_SEATS_HELP, clearSeatsOptions } = await import("../src/launch/clearSeatsPlan.js");
    for (const line of CLEAR_SEATS_HELP) print(line);
    if (flags.has("--help")) return 0;
    const options = clearSeatsOptions(flags);
    if (!existsSync(ARTIFACT)) await forgeBuild();
    const { clearSeats } = await import("../src/launch/clearSeats.js");
    const targetArgs = TARGET_FLAGS.filter((f) => flags.has(f)).map((f) => `${f} ${flags.get(f)}`).join(" ");
    return (await clearSeats(options, targetArgs, print)) ? 0 : 1;
  }
  const target = targetOf(flags);
  if (command === "drain") {
    const { DRAIN_HELP, drainOptions } = await import("../src/launch/drainPlan.js");
    for (const line of DRAIN_HELP) print(line);
    if (flags.has("--help")) return 0;
    const options = drainOptions(flags);
    if (!existsSync(ARTIFACT)) await forgeBuild();
    const { drain } = await import("../src/launch/drain.js");
    const targetArgs = TARGET_FLAGS.filter((f) => flags.has(f)).map((f) => `${f} ${flags.get(f)}`).join(" ");
    return (await drain(target, options, targetArgs, print)) ? 0 : 1;
  }
  const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
  // The contract ABIs come from the forge artifacts, so the modules that read them are imported after this.
  if (!existsSync(ARTIFACT)) await forgeBuild();
  const ops = await import("../src/launch/operate.js");
  switch (command) {
    case "status": {
      const { helperWallets, readStatus, statusLines, statusProblems } = await import("../src/launch/status.js");
      const { transportFor } = await import("../src/table/chain.js");
      const record = loadRecord(target);
      const status = await readStatus(createReadClient(target.mode, transportFor(target.mode)), record, undefined, helperWallets(target.keyDir, record));
      for (const line of statusLines(record, status, config.funding.relayerLowWei, closedTables(config))) print(line);
      return statusProblems(status).length === 0 ? 0 : 1;
    }
    case "env": {
      const { writeEnvFilesChecked } = await import("../src/launch/envFile.js");
      const { transportFor } = await import("../src/table/chain.js");
      const client = createReadClient(target.mode, transportFor(target.mode));
      const file = (name: string): string | undefined => (flags.has(name) ? fromCaller(required(flags, name)) : undefined);
      const outputs = { out: file("--out"), botsOut: file("--bots-out"), apiOrigin: flags.get("--api-origin"), webOrigin: flags.get("--web-origin") };
      const toWallet = flags.has("--to-wallet") ? telAmount("--to-wallet", flags.get("--to-wallet")) : undefined;
      const lines = await writeEnvFilesChecked(target, outputs, config.funding.relayerLowWei, config.funding.faucetClaimWei, toWallet, closedTables(config), flags.has("--replaced-checked"), client);
      for (const line of lines) print(line);
      return 0;
    }
    case "add-tables": {
      const { addTables } = await import("../src/launch/tables.js");
      await addTables(target, config, flags.has("--dry-run"), print);
      return 0;
    }
    case "fund-faucet":
      await ops.fundFaucet(target, telAmount("--amount", flags.get("--amount")), print);
      return 0;
    case "fund-gifts":
      await ops.fundGifts(target, telAmount("--amount", flags.get("--amount")), print);
      return 0;
    case "fund-bots":
      await ops.fundBots(target, telAmount("--amount", flags.get("--amount")), print);
      return 0;
    case "fund-operator":
      await ops.fundOperator(target, config, flags.has("--amount") ? telAmount("--amount", flags.get("--amount")) : undefined, print);
      return 0;
    case "fund-relayer":
      await ops.fundRelayer(target, telAmount("--amount", flags.get("--amount")), print);
      return 0;
    case "sponsor":
      await ops.setSponsor(target, flags.has("--dry-run"), print);
      return 0;
    case "pause":
    case "unpause":
      await ops.setPaused(target, command === "pause", print);
      return 0;
    case "flag":
      await ops.setFlags(target, required(flags, "--address"), ops.parseFlagNames(required(flags, "--flags")), print);
      return 0;
    case "sweep":
      await ops.sweep(target, flags.has("--server-stopped"), print, closedTables(config));
      return 0;
    case "recycle-rake":
      await ops.recycleRake(target, flags.has("--dry-run"), print);
      return 0;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "the command failed"}\n`);
    process.exitCode = 1;
  },
);
