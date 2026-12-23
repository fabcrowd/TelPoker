import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";
import { KEY_ENV_NAME } from "../../key.js";
import { redactAll } from "../keys.js";
import { ChildWatch } from "./childWatch.js";
import { lineSplitter, parseTimingLine, type ServerHandTiming } from "./speed.js";
import { API_ORIGIN, SERVER_PORT, WEB_ORIGIN, WEB_PORT, WS_URL } from "./env.js";

const TAIL_LINES = 60;
const READY_TIMEOUT_MS = 180_000;
/** The server bounds its own stop at 55 s; one that still runs after this is killed. */
const GRACEFUL_STOP_WAIT_MS = 120_000;
/** What the server prints only after a clean stop, before it exits with code 0 (its TABLE_STDIN_STOP interface). */
export const SERVER_STOPPED_LINE = "table server stopped cleanly";
/** The server's warning when a hand outlasted its grace: still a clean stop, and the hand is left open on the chain. */
const HAND_LEFT_OPEN_TEXT = "stopped with the hand still open";
const SERVER_DIR = fileURLToPath(new URL("../../../../server/", import.meta.url));
const WEB_DIR = fileURLToPath(new URL("../../../../web/", import.meta.url));
const SHARED_DIR = fileURLToPath(new URL("../../../../packages/shared/", import.meta.url));

/** A child process this script started, with the tail of its output for the failure report. */
export interface Child {
  name: string;
  proc: ChildProcess;
  tail: string[];
  /** The server's "hand timing" lines, in order. */
  timings?: ServerHandTiming[];
}

/** Every long-lived child a run starts through this file is watched; a run guards its steps with it. */
export const childWatch: ChildWatch = new ChildWatch(
  (line) => void process.stdout.write(`${line}\n`),
  (child) => stopChild(child),
);

function watched(child: Child): Child {
  childWatch.add(child);
  return child;
}

/** The test key never reaches a child, whatever the parent's environment holds. */
function cleanEnv(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== KEY_ENV_NAME) env[k] = v;
  return { ...env, ...extra };
}

function spawnNode(name: string, cwd: string, args: string[], extra: Record<string, string>, secrets: readonly Hex[], stdin: "ignore" | "pipe" = "ignore"): Child {
  const proc = spawn(process.execPath, args, { cwd, env: cleanEnv(extra), stdio: [stdin, "pipe", "pipe"], windowsHide: true });
  const child: Child = { name, proc, tail: [] };
  const keep = (data: Buffer): void => {
    for (const line of data.toString("utf8").split(/\r?\n/)) {
      if (line.trim() === "") continue;
      child.tail.push(redactAll(line, secrets));
      if (child.tail.length > TAIL_LINES) child.tail.shift();
    }
  };
  proc.stdout?.on("data", keep);
  proc.stderr?.on("data", keep);
  const timings: ServerHandTiming[] = [];
  child.timings = timings;
  const lines = lineSplitter((line) => {
    const timing = parseTimingLine(line);
    if (timing !== null) timings.push(timing);
  });
  proc.stderr?.on("data", (data: Buffer) => lines.push(data.toString("utf8")));
  proc.stderr?.on("end", () => lines.end());
  return child;
}

/** Runs a node script to its end (a build); rejects with the output tail when it fails. */
export function runNode(name: string, cwd: string, args: string[], extra: Record<string, string> = {}): Promise<void> {
  const child = spawnNode(name, cwd, args, extra, []);
  return new Promise((resolve, reject) => {
    child.proc.once("error", reject);
    child.proc.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${name} failed with code ${code}:\n${child.tail.join("\n")}`))));
  });
}

export function buildShared(): Promise<void> {
  const tsc = join(dirname(createRequire(SHARED_DIR).resolve("typescript/package.json")), "lib", "tsc.js");
  return runNode("shared build", SHARED_DIR, [tsc, "-p", "tsconfig.build.json"]);
}

function nextBin(): string {
  return createRequire(`${WEB_DIR}package.json`).resolve("next/dist/bin/next");
}

/** The web page's list of earlier PlayerVault addresses (`--earlier`): comma-separated, public addresses only. Next inlines NEXT_PUBLIC_ values at build time, so the build gets it too. */
export function earlierVaultsEnv(earlierVaults: readonly string[]): Record<string, string> {
  return earlierVaults.length === 0 ? {} : { NEXT_PUBLIC_EARLIER_VAULTS: earlierVaults.join(",") };
}

/** API_ORIGIN is read by next.config.ts at build time, so the build gets it too. `extra` replaces or adds settings (an API on an origin of its own). */
export function buildWeb(earlierVaults: readonly string[] = [], extra: Record<string, string> = {}): Promise<void> {
  return runNode("next build", WEB_DIR, [nextBin(), "build"], { API_ORIGIN, ...earlierVaultsEnv(earlierVaults), ...extra });
}

export function startWeb(earlierVaults: readonly string[] = [], extra: Record<string, string> = {}): Child {
  return watched(spawnNode("web", WEB_DIR, [nextBin(), "start", "--port", String(WEB_PORT)], { API_ORIGIN, ...earlierVaultsEnv(earlierVaults), ...extra }, []));
}

export interface ServerEnv {
  mode: "fork" | "real";
  rpcUrl: string | undefined;
  ledger: string;
  vault: string;
  registry: string;
  relayerKey: Hex;
  tableId: number;
  /** TABLE_HAND_GAP_SECONDS: the table's pause between a settled hand and the next one; the server refuses 0. */
  handGapSeconds: number;
  /** Default "pglite:memory". The open table passes pglite:<dir> so profiles survive a restart. */
  databaseUrl?: string;
  /** More server settings (several tables, the faucet, the house bots); they replace the ones above. */
  extra?: Record<string, string>;
  /** Further keys named in `extra`, removed from the output the run keeps. */
  secrets?: readonly Hex[];
}

/** The relayer key goes to the server through its environment only; it is never printed. */
export function startServer(env: ServerEnv): Child {
  const extra: Record<string, string> = {
    DATABASE_URL: env.databaseUrl ?? "pglite:memory",
    WEB_ORIGIN,
    TELCOIN_NETWORK: "adiri",
    PORT: String(SERVER_PORT),
    NODE_ENV: "test",
    TABLE_IDS: String(env.tableId),
    HAND_LEDGER_ADDRESS: env.ledger,
    PLAYER_VAULT_ADDRESS: env.vault,
    COMPLIANCE_REGISTRY_ADDRESS: env.registry,
    RELAYER_PRIVATE_KEY: env.relayerKey,
    TABLE_HAND_GAP_SECONDS: String(env.handGapSeconds),
    TABLE_IDLE_POLL_SECONDS: "1",
    TABLE_POLL_SECONDS: env.mode === "fork" ? "0.1" : "0.25",
    PUBLIC_WS_URL: WS_URL,
    TABLE_STDIN_STOP: "1",
    ...(env.rpcUrl !== undefined ? { TABLE_RPC_URL: env.rpcUrl } : {}),
    ...env.extra,
  };
  return startServerWith(extra, [env.relayerKey, ...(env.secrets ?? [])]);
}

/** Starts the server with exactly these settings on top of the parent's environment; `secrets` are removed from the output it keeps. */
export function startServerWith(settings: Record<string, string>, secrets: readonly Hex[]): Child {
  return watched(spawnNode("server", SERVER_DIR, ["--import", "tsx", "src/main.ts"], settings, secrets, "pipe"));
}

/** Starts the house-bot process with exactly these settings; `secrets` (the bots' keys) are removed from the output it keeps. */
export function startHouseBots(settings: Record<string, string>, secrets: readonly Hex[]): Child {
  return watched(spawnNode("house bots", SERVER_DIR, ["--import", "tsx", "src/bot/main.ts"], settings, secrets));
}

/** Polls a URL until it answers, the child exits, or the time runs out. */
export async function waitForHttp(url: string, child: Child, timeoutMs: number = READY_TIMEOUT_MS): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.proc.exitCode !== null) throw new Error(`${child.name} exited with code ${child.proc.exitCode}:\n${child.tail.join("\n")}`);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${child.name} did not answer ${url} in time:\n${child.tail.join("\n")}`);
}

/** "graceful": exit code 0 with the server's own line. "unclean": it ended by itself in any other way. "forced": it was still running. */
export type StopOutcome = "graceful" | "unclean" | "forced";

/** Pure: how the stop went, from the exit code (null while the process runs) and the output tail. A missing line is never a success. */
export function stopOutcome(exitCode: number | null, tail: readonly string[]): StopOutcome {
  if (exitCode === null) return "forced";
  return exitCode === 0 && tail.some((line) => line.includes(SERVER_STOPPED_LINE)) ? "graceful" : "unclean";
}

/** Pure: the line that tells a person how the stop went. The run's own close steps follow in every case. */
export function stopLine(outcome: StopOutcome, exitCode: number | null, tail: readonly string[]): string {
  const open = tail.some((line) => line.includes(HAND_LEFT_OPEN_TEXT)) ? "; a hand was left open" : "";
  if (outcome === "graceful") return `server stop: clean stop, exit code 0${open}`;
  if (outcome === "unclean") return `server stop: unclean stop with exit code ${String(exitCode)}${open}; the close steps go on as after a forced kill`;
  return "server stop: forced kill, it was still running after the wait";
}

/** Pure: a run that closes its table asks the server to stop. The scripted fork run has killed its server mid-hand on purpose, so there is nobody to ask. */
export function closeStopPath(run: "open" | "scripted", mode: "fork" | "real"): "graceful" | "forced" {
  return run === "scripted" && mode === "fork" ? "forced" : "graceful";
}

/** Asks the server to stop through its stdin and waits for its exit; kills it when it still runs after `waitMs`. Prints which of the three happened. */
export async function stopServer(server: Child, print: (line: string) => void, waitMs: number = GRACEFUL_STOP_WAIT_MS): Promise<StopOutcome> {
  const { proc } = server;
  // "close" comes after the last output, so the server's own line is in the tail by then.
  const closed = new Promise<void>((resolve) => {
    if (proc.exitCode !== null) resolve();
    else proc.once("close", () => resolve());
  });
  // A server that has just died has closed its end of the pipe; its exit code tells what happened.
  proc.stdin?.on("error", () => undefined);
  childWatch.stopping(proc);
  proc.stdin?.write("stop\n");
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([closed, new Promise<void>((resolve) => (timer = setTimeout(resolve, waitMs)))]);
  clearTimeout(timer);
  const outcome = stopOutcome(proc.exitCode, server.tail);
  if (outcome === "forced") stopChild(server);
  print(stopLine(outcome, proc.exitCode, server.tail));
  return outcome;
}

/** The server's stop at the normal end of a run. */
export async function stopAtClose(server: Child, run: "open" | "scripted", mode: "fork" | "real", print: (line: string) => void): Promise<StopOutcome> {
  if (closeStopPath(run, mode) === "graceful") return stopServer(server, print);
  stopChild(server);
  print("server stop: forced kill, on purpose (the scripted fork run kills its server mid-hand)");
  return "forced";
}

/** Pure: a server that crashes while it is asked to stop fails the run; the exit is one the run asked for, so the watch does not see it. */
export function uncleanStopProblem(outcome: StopOutcome): string | null {
  return outcome === "unclean" ? "the server's stop at the end was an unclean stop (see the server stop line and its output)" : null;
}

/** Stops a child this script started, with its own children (Windows needs the tree flag). */
export function stopChild(child: Child | undefined): void {
  const pid = child?.proc.pid;
  if (child === undefined || pid === undefined || child.proc.exitCode !== null) return;
  childWatch.stopping(child.proc);
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  else child.proc.kill("SIGKILL");
}
