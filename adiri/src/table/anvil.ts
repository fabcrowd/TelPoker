import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { FORK_PORT, FORK_RPC_URL } from "../mode.js";
import { ADIRI } from "../network.js";

const ANVIL_READY_TIMEOUT_MS = 30_000;
const CONTRACTS_DIR = new URL("../../../contracts/", import.meta.url);

// Block time 1 s on the fork, so the chain's clock keeps moving and reads see a fresh timestamp.
export const FORK_BLOCK_TIME_SECONDS = 1;

function foundryBinary(name: string, envName: string): string {
  const fromEnv = process.env[envName];
  if (fromEnv) return fromEnv;
  const base = join(homedir(), ".foundry", "bin", name);
  return process.platform === "win32" ? `${base}.exe` : base;
}

/** The deploy step reads the forge artifacts, so they are rebuilt first (as scripts/run-live.ts does for the probe). */
export function forgeBuild(): Promise<void> {
  const bin = foundryBinary("forge", "FORGE_BIN");
  if (!existsSync(bin)) return Promise.reject(new Error(`forge not found at ${bin}; set FORGE_BIN`));
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["build"], { cwd: CONTRACTS_DIR, stdio: "inherit" });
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

const FORK_CLOCK_TOLERANCE_SECONDS = 3;
const FORK_CLOCK_ALIGN_TIMEOUT_MS = 10_000;

async function forkRpc(method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(FORK_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(5_000),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (body.error !== undefined) throw new Error(`${method} on the fork failed: ${body.error.message ?? "unknown error"}`);
  return body.result;
}

async function forkLatestTimestamp(): Promise<number> {
  const block = (await forkRpc("eth_getBlockByNumber", ["latest", false])) as { timestamp: string };
  return Number.parseInt(block.timestamp, 16);
}

/**
 * A fork's clock starts at the forked block's timestamp, and Adiri's latest block can be minutes old (it makes a block only
 * when a transaction waits). On the real chain a block is stamped when it is made, so the fork is moved to the wall clock:
 * otherwise every contract timeout, which counts seconds of block.timestamp, would come due late by the forked block's age.
 */
async function alignForkClock(): Promise<void> {
  const nowSeconds = (): number => Math.floor(Date.now() / 1000);
  if ((await forkLatestTimestamp()) < nowSeconds()) await forkRpc("evm_setNextBlockTimestamp", [nowSeconds()]);
  const deadline = Date.now() + FORK_CLOCK_ALIGN_TIMEOUT_MS;
  let behind = nowSeconds() - (await forkLatestTimestamp());
  while (behind > FORK_CLOCK_TOLERANCE_SECONDS && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    behind = nowSeconds() - (await forkLatestTimestamp());
  }
  if (behind > FORK_CLOCK_TOLERANCE_SECONDS) throw new Error(`the fork's clock is ${behind} s behind the wall clock after alignment`);
}

/** Starts an anvil fork of the preset's RPC and returns once eth_chainId on it equals the preset's chain ID and its clock is the wall clock. */
export async function startFork(): Promise<ChildProcess> {
  const bin = foundryBinary("anvil", "ANVIL_BIN");
  if (!existsSync(bin)) throw new Error(`anvil not found at ${bin}; set ANVIL_BIN`);
  const upstream = ADIRI.rpcUrls[0];
  if (upstream === undefined) throw new Error("Adiri preset has no RPC URL");
  if ((await rpcChainId(FORK_RPC_URL)) !== undefined) throw new Error(`port ${FORK_PORT} is already in use; not starting a second anvil`);
  const args = ["--fork-url", upstream, "--port", String(FORK_PORT), "--host", "127.0.0.1", "--block-time", String(FORK_BLOCK_TIME_SECONDS)];
  const child = spawn(bin, args, { stdio: "ignore" });
  const exited = new Promise<never>((_, reject) => child.once("exit", (code) => reject(new Error(`anvil exited early with code ${code}`))));
  const ready = (async (): Promise<void> => {
    const deadline = Date.now() + ANVIL_READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if ((await rpcChainId(FORK_RPC_URL)) === ADIRI.chainId) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("anvil did not become ready in time: eth_chainId never equaled the preset's chain ID");
  })();
  try {
    await Promise.race([ready, exited]);
    await Promise.race([alignForkClock(), exited]);
  } catch (error) {
    child.kill();
    throw error;
  }
  return child;
}
