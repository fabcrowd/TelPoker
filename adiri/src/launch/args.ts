import { parseEther } from "viem";
import { forkTarget, fromCaller, realTarget, type LaunchTarget } from "./paths.js";

/** Pure: the flags of a command line. A flag in `withValue` takes the next word; anything not listed is refused. */
export function parseFlags(args: readonly string[], withValue: readonly string[], bare: readonly string[] = []): Map<string, string> {
  const found = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const flag = args[i] as string;
    if (found.has(flag)) throw new Error(`${flag} is given twice`);
    if (bare.includes(flag)) found.set(flag, "");
    else if (withValue.includes(flag)) {
      const value = args[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
      found.set(flag, value);
    } else throw new Error(`unknown argument ${flag}; known: ${[...withValue, ...bare].join(", ")}`);
  }
  return found;
}

/** Pure: a TEL amount as a person types it, in wei. */
export function telAmount(flag: string, text: string | undefined): bigint {
  if (text === undefined || !/^\d+(\.\d{1,18})?$/.test(text)) throw new Error(`${flag} needs an amount of TEL, for example 0.05`);
  const wei = parseEther(text);
  if (wei === 0n) throw new Error(`${flag} must be more than 0`);
  return wei;
}

export const TARGET_FLAGS = ["--dir", "--fork"] as const;

/** `--fork <folder>`: a launch on the local anvil fork, kept in that folder. Without it the launch is the real one. `--dir` names the real key folder. */
export function targetOf(flags: ReadonlyMap<string, string>): LaunchTarget {
  const fork = flags.get("--fork");
  const dir = flags.get("--dir");
  if (fork !== undefined) {
    if (dir !== undefined) throw new Error("--dir does not go with --fork: a fork launch keeps its keys in its own folder");
    return forkTarget(fromCaller(fork));
  }
  return dir === undefined ? realTarget() : realTarget(fromCaller(dir));
}
