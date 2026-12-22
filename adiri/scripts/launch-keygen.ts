import { parseFlags } from "../src/launch/args.js";
import { createLaunchKeys, keygenLines } from "../src/launch/keys.js";
import { defaultLaunchKeyDir, fromCaller } from "../src/launch/paths.js";

// Creates the four launch keys: launch-keygen.ts [--dir <folder>]. Prints addresses only.
try {
  const dir = parseFlags(process.argv.slice(2), ["--dir"]).get("--dir");
  const folder = dir === undefined ? defaultLaunchKeyDir() : fromCaller(dir);
  const { addresses, ownerOnly } = createLaunchKeys(folder);
  process.stdout.write(`${keygenLines(folder, addresses, ownerOnly).join("\n")}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "keygen failed"}\n`);
  process.exitCode = 1;
}
