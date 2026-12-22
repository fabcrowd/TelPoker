import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Mode } from "../mode.js";
import { RESULTS_ROOT } from "../results.js";

export const REPO_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
export const LAUNCH_CONFIG_FILE = join(REPO_ROOT, "infra", "launch", "adiri.json");
const RECORD_NAME = "deployment.adiri.json";
/** Ignored by git: the only place inside the repo that may hold keys, and only a fork's. */
const FORK_ROOT = join(RESULTS_ROOT, "fork");

/** Outside the repo, next to the project's other keys. */
export const defaultLaunchKeyDir = (home: string = homedir()): string => join(home, ".telcoinpoker", "launch", "adiri");

/** The path with every link of its existing part resolved, so a junction into the repo is seen as inside it. */
function realPath(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync.native(full);
  const parent = dirname(full);
  return parent === full ? full : join(realPath(parent), basename(full));
}

export function isInside(path: string, root: string): boolean {
  const rel = relative(realPath(root), realPath(path));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/** Refuses a directory for keys that git could pick up. */
export function assertKeyDir(dir: string): void {
  if (isInside(dir, REPO_ROOT) && !isInside(dir, FORK_ROOT)) throw new Error(`refusing to keep keys inside the repo: ${dir}`);
}

/** npm runs a workspace script in the workspace's folder; a relative path means the folder the person typed it in. */
export const fromCaller = (path: string, env: Record<string, string | undefined> = process.env): string => resolve(env.INIT_CWD ?? process.cwd(), path);

/** Where one launch keeps its keys and its record. */
export interface LaunchTarget {
  mode: Mode;
  keyDir: string;
  recordFile: string;
  /** A second copy of the record, and the record of a failed deployment. */
  resultsDir: string;
}

export function realTarget(keyDir: string = defaultLaunchKeyDir()): LaunchTarget {
  assertKeyDir(keyDir);
  return { mode: "real", keyDir, recordFile: join(REPO_ROOT, "infra", "launch", RECORD_NAME), resultsDir: join(RESULTS_ROOT, "real", "launch") };
}

/** A fork's launch lives in one folder under adiri/results/fork and never touches infra/launch or the real keys. */
export function forkTarget(workDir: string): LaunchTarget {
  if (!isInside(workDir, FORK_ROOT)) throw new Error(`a fork launch keeps its files under ${FORK_ROOT}`);
  return { mode: "fork", keyDir: join(workDir, "keys"), recordFile: join(workDir, RECORD_NAME), resultsDir: join(workDir, "results") };
}

export const newForkDir = (now: Date = new Date()): string => join(FORK_ROOT, "launch", now.toISOString().replace(/[:.]/g, "-"));
