import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createReadClient } from "../src/client.js";
import { parseFlags, TARGET_FLAGS, targetOf, telAmount } from "../src/launch/args.js";
import { loadLaunchConfig } from "../src/launch/config.js";
import { fromCaller, LAUNCH_CONFIG_FILE } from "../src/launch/paths.js";
import { loadRecord } from "../src/launch/record.js";
import { forgeBuild } from "../src/table/anvil.js";

// The operator commands of a deployed launch: launch-ops.ts <command> [flags]. Real chain unless --fork <folder> is given.
const COMMANDS = ["status", "env", "fund-operator", "fund-relayer", "pause", "unpause", "flag", "sweep"] as const;
type Command = (typeof COMMANDS)[number];
const VALUE_FLAGS: Record<Command, readonly string[]> = {
  status: [], env: ["--out"], "fund-operator": ["--amount"], "fund-relayer": ["--amount"], pause: [], unpause: [], flag: ["--address", "--flags"], sweep: [],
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
  const flags = parseFlags(rest, [...TARGET_FLAGS, ...VALUE_FLAGS[command]], command === "sweep" ? ["--server-stopped"] : []);
  const target = targetOf(flags);
  const config = loadLaunchConfig(LAUNCH_CONFIG_FILE);
  // The contract ABIs come from the forge artifacts, so the modules that read them are imported after this.
  if (!existsSync(ARTIFACT)) await forgeBuild();
  const ops = await import("../src/launch/operate.js");
  switch (command) {
    case "status": {
      const { readStatus, statusLines, statusProblems } = await import("../src/launch/status.js");
      const { transportFor } = await import("../src/table/chain.js");
      const record = loadRecord(target);
      const status = await readStatus(createReadClient(target.mode, transportFor(target.mode)), record);
      for (const line of statusLines(record, status, config.funding.relayerLowWei)) print(line);
      return statusProblems(status).length === 0 ? 0 : 1;
    }
    case "env": {
      const { writeServerEnv } = await import("../src/launch/envFile.js");
      for (const line of writeServerEnv(target, fromCaller(required(flags, "--out")), config.funding.relayerLowWei)) print(line);
      return 0;
    }
    case "fund-operator":
      await ops.fundOperator(target, config, flags.has("--amount") ? telAmount("--amount", flags.get("--amount")) : undefined, print);
      return 0;
    case "fund-relayer":
      await ops.fundRelayer(target, telAmount("--amount", flags.get("--amount")), print);
      return 0;
    case "pause":
    case "unpause":
      await ops.setPaused(target, command === "pause", print);
      return 0;
    case "flag":
      await ops.setFlags(target, required(flags, "--address"), ops.parseFlagNames(required(flags, "--flags")), print);
      return 0;
    case "sweep":
      await ops.sweep(target, flags.has("--server-stopped"), print);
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
