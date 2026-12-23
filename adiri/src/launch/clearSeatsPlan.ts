import { TARGET_FLAGS, targetOf } from "./args.js";
import { assertKeyDir, fromCaller, isInside, type LaunchTarget } from "./paths.js";

// The arguments of launch:clear-seats.

export const CLEAR_SEATS_HELP = [
  "usage: npm run launch:clear-seats -- --server-stopped [--record <deployment record>] [--dir <key folder>] [--dry-run] [--max-wait-minutes <n>] [--fork <folder>]",
  "Frees every seat of every table of a deployment. An open hand is first ended by the contract's own timeouts; each stack goes to its owner's lobby balance, which only the owner can withdraw.",
  "It signs with the relayer key only and sends no TEL to anyone. It moves no lobby balance, rake or hand fee.",
  "--server-stopped says that no server drives these tables. --record and --dir name an earlier deployment's record and keys; without them it takes the current ones.",
  "--dry-run prints the open hands and seats and sends nothing. --max-wait-minutes bounds the waiting for the contract's timeouts (default 20); a second run continues.",
  "With --fork, --dir must be inside the fork folder.",
];

const DEFAULT_MAX_WAIT_MINUTES = 20;

export interface ClearSeatsOptions {
  target: LaunchTarget;
  dryRun: boolean;
  maxWaitMinutes: number;
}

/** The record and keys named on the command line in place of the current ones. */
function targetWith(flags: ReadonlyMap<string, string>): LaunchTarget {
  // targetOf refuses --dir with --fork, so it is given the fork alone and --dir is checked here.
  const fork = flags.get("--fork");
  const target = targetOf(new Map([...flags].filter(([flag]) => (TARGET_FLAGS as readonly string[]).includes(flag) && (flag === "--fork" || fork === undefined))));
  const record = flags.get("--record");
  const dir = flags.get("--dir");
  const keyDir = dir === undefined ? target.keyDir : fromCaller(dir);
  if (dir !== undefined && fork !== undefined && !isInside(keyDir, fromCaller(fork))) throw new Error("--dir with --fork must be inside the fork folder: a fork launch keeps its keys there");
  assertKeyDir(keyDir);
  return { ...target, keyDir, recordFile: record === undefined ? target.recordFile : fromCaller(record) };
}

/** The checked arguments, or an error before anything is read. */
export function clearSeatsOptions(flags: ReadonlyMap<string, string>): ClearSeatsOptions {
  if (!flags.has("--server-stopped")) throw new Error("say that the server is stopped with --server-stopped. Nothing was sent.");
  const wait = flags.get("--max-wait-minutes");
  if (wait !== undefined && !/^[1-9][0-9]*$/.test(wait)) throw new Error("--max-wait-minutes needs a whole number of minutes, 1 or more");
  return { target: targetWith(flags), dryRun: flags.has("--dry-run"), maxWaitMinutes: wait === undefined ? DEFAULT_MAX_WAIT_MINUTES : Number(wait) };
}
