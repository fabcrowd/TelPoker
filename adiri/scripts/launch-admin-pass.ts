import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { adminPassStatus, deployAdminPass } from "../src/launch/adminPass.js";
import { parseFlags, TARGET_FLAGS, targetOf } from "../src/launch/args.js";
import { forgeBuild } from "../src/table/anvil.js";

// The admin pass of a launch: launch-admin-pass.ts --issuer <address> [--dry-run] [--replace], or --status.
// Real chain unless --fork <folder> is given (an anvil fork that is already running, with that folder's operator key).
const ARTIFACT = fileURLToPath(new URL("../../contracts/out/AdminPass.sol/AdminPass.json", import.meta.url));

const print = (line: string): void => void process.stdout.write(`${line}\n`);

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2), [...TARGET_FLAGS, "--issuer"], ["--dry-run", "--replace", "--status"]);
  const target = targetOf(flags);
  const issuer = flags.get("--issuer");
  if (flags.has("--status")) {
    if (issuer !== undefined || flags.has("--dry-run") || flags.has("--replace")) throw new Error("--status goes with --dir or --fork only");
    if (!existsSync(ARTIFACT)) await forgeBuild();
    return adminPassStatus(target, print);
  }
  if (issuer === undefined) throw new Error("usage: launch-admin-pass.ts --issuer <address> [--dry-run] [--replace] | --status");
  const dryRun = flags.has("--dry-run");
  if (!dryRun) await forgeBuild();
  await deployAdminPass(target, { issuer, dryRun, replace: flags.has("--replace") }, print);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : "the command failed"}\n`);
  process.exitCode = 1;
});
