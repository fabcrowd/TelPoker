import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { judgeReport } from "../src/judge.js";
import { FORK_PORT, FORK_RPC_URL, type Mode } from "../src/mode.js";
import { ADIRI } from "../src/network.js";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ANVIL_READY_TIMEOUT_MS = 30_000;

type Suite = "read" | "fork" | "funded";

function parseBlockTime(argv: string[]): number | undefined {
  // `npm run adiri:fork -- --block-time 20` reaches here as npm_config_block_time; a direct run passes the flag itself.
  const index = argv.indexOf("--block-time");
  const inline = argv.find((a) => a.startsWith("--block-time="))?.slice("--block-time=".length);
  // Through npm the flag becomes npm_config_block_time="true" and the number arrives as the next positional argument.
  const viaNpm = process.env.npm_config_block_time === "true" ? argv.slice(1).find((a) => /^\d+$/.test(a)) : process.env.npm_config_block_time;
  const raw = inline ?? (index >= 0 ? argv[index + 1] : undefined) ?? viaNpm;
  if (raw === undefined || raw === "") return undefined;
  const seconds = Number(raw);
  if (!Number.isInteger(seconds) || seconds < 1) throw new Error("--block-time must be a whole number of seconds, 1 or more");
  return seconds;
}

function parseArgs(argv: string[]): { suite: Suite; pin: boolean; blockTime: number | undefined } {
  const suite = argv[0];
  if (suite !== "read" && suite !== "fork" && suite !== "funded") throw new Error("usage: run-live.ts <read|fork|funded> [--pin]");
  // `npm run adiri:read -- --pin` goes through the root script, where npm keeps the flag and sets npm_config_pin instead.
  const pin = argv.includes("--pin") || process.env.npm_config_pin === "true";
  if (pin && suite === "fork") throw new Error("--pin is only for real runs (read, funded)");
  const blockTime = parseBlockTime(argv);
  if (blockTime !== undefined && suite !== "fork") throw new Error("--block-time is only for the fork suite");
  return { suite, pin, blockTime };
}

function vitestBin(): string {
  const pkg = createRequire(import.meta.url).resolve("vitest/package.json");
  return join(dirname(pkg), "vitest.mjs");
}

function anvilBinary(): string {
  const fromEnv = process.env.ANVIL_BIN;
  if (fromEnv) return fromEnv;
  const base = join(homedir(), ".foundry", "bin", "anvil");
  return process.platform === "win32" ? `${base}.exe` : base;
}

function forgeBinary(): string {
  const fromEnv = process.env.FORGE_BIN;
  if (fromEnv) return fromEnv;
  const base = join(homedir(), ".foundry", "bin", "forge");
  return process.platform === "win32" ? `${base}.exe` : base;
}

/** The funded suites read the probe from the forge artifact, so it is rebuilt first. */
function forgeBuild(): Promise<void> {
  const bin = forgeBinary();
  if (!existsSync(bin)) return Promise.reject(new Error(`forge not found at ${bin}; set FORGE_BIN`));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["build"], { cwd: join(ROOT, "..", "contracts"), stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`forge build failed with code ${code}`))));
  });
}

async function rpcChainId(url: string): Promise<number | undefined> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      signal: AbortSignal.timeout(2_000),
    });
    const body = (await res.json()) as { result?: string };
    return body.result === undefined ? undefined : Number.parseInt(body.result, 16);
  } catch {
    return undefined;
  }
}

async function startAnvil(blockTime: number | undefined): Promise<ChildProcess> {
  const bin = anvilBinary();
  if (!existsSync(bin)) throw new Error(`anvil not found at ${bin}; set ANVIL_BIN`);
  const upstream = ADIRI.rpcUrls[0];
  if (upstream === undefined) throw new Error("Adiri preset has no RPC URL");
  if ((await rpcChainId(FORK_RPC_URL)) !== undefined) throw new Error(`port ${FORK_PORT} is already in use; not starting a second anvil`);
  // Without --block-time anvil mines every transaction at once; with it a block comes every N seconds, like a slow chain.
  const args = ["--fork-url", upstream, "--port", String(FORK_PORT), "--host", "127.0.0.1", ...(blockTime !== undefined ? ["--block-time", String(blockTime)] : [])];
  const child = spawn(bin, args, { stdio: "ignore" });
  const exited = new Promise<never>((_, reject) => child.once("exit", (code) => reject(new Error(`anvil exited early with code ${code}`))));
  const ready = (async (): Promise<void> => {
    const deadline = Date.now() + ANVIL_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if ((await rpcChainId(FORK_RPC_URL)) === ADIRI.chainId) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("anvil did not become ready in time");
  })();
  try {
    await Promise.race([ready, exited]);
  } catch (error) {
    child.kill();
    throw error;
  }
  return child;
}

function runVitest(file: string, mode: Mode, pin: boolean, reportPath: string): Promise<number> {
  const args = [vitestBin(), "run", "--config", "vitest.live.config.ts", file, "--reporter=default", "--reporter=json", `--outputFile.json=${reportPath}`];
  const env = { ...process.env, ADIRI_LIVE: "1", ADIRI_MODE: mode, ADIRI_PIN: pin ? "1" : "0" };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

async function main(): Promise<number> {
  const { suite, pin, blockTime } = parseArgs(process.argv.slice(2));
  const mode: Mode = suite === "fork" ? "fork" : "real";
  const file = suite === "read" ? "test/live/read.test.ts" : "test/live/funded.test.ts";
  const label = suite === "fork" ? "funded" : suite;
  const workDir = mkdtempSync(join(tmpdir(), "adiri-live-"));
  const reportPath = join(workDir, "report.json");
  let anvil: ChildProcess | undefined;
  try {
    if (suite !== "read") await forgeBuild();
    if (suite === "fork") anvil = await startAnvil(blockTime);
    await runVitest(file, mode, pin, reportPath);
    const verdict = existsSync(reportPath)
      ? judgeReport(JSON.parse(readFileSync(reportPath, "utf8")))
      : judgeReport(undefined);
    process.stdout.write(`ADIRI ${label} ${mode}: ${verdict.passed} passed, ${verdict.skipped} skipped${blockTime !== undefined ? ` (block time ${blockTime} s)` : ""}${verdict.ok ? "" : ` (FAILED: ${verdict.reasons.join("; ")})`}\n`);
    return verdict.ok ? 0 : 1;
  } finally {
    if (anvil !== undefined) anvil.kill();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : "run-live failed"}\n`);
    process.exitCode = 1;
  },
);
