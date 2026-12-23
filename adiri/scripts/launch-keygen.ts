import { parseFlags } from "../src/launch/args.js";
import { botCount, loadLaunchConfig } from "../src/launch/config.js";
import { addMissingKeys, missingKeyLines } from "../src/launch/keys.js";
import { defaultLaunchKeyDir, fromCaller, LAUNCH_CONFIG_FILE } from "../src/launch/paths.js";

// Creates the launch keys that are missing: launch-keygen.ts [--dir <folder>]. Prints addresses only.
try {
  const dir = parseFlags(process.argv.slice(2), ["--dir"]).get("--dir");
  const folder = dir === undefined ? defaultLaunchKeyDir() : fromCaller(dir);
  const added = addMissingKeys(folder, botCount(loadLaunchConfig(LAUNCH_CONFIG_FILE)));
  process.stdout.write(`${missingKeyLines(folder, added).join("\n")}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "keygen failed"}\n`);
  process.exitCode = 1;
}
