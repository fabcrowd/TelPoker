import type { Abi, PublicClient } from "viem";
import type { Mode } from "../mode.js";
import { loadAllArtifacts } from "./artifacts.js";
import type { Deployment } from "./deploy.js";

// The contract's timeouts count seconds of block.timestamp. Adiri makes a block only when a transaction waits, so the
// run never mines to pass time: on the real chain it waits wall-clock seconds and lets the call's own transaction make
// the block; on the fork it moves the chain's clock (evm_increaseTime, then one mined block).

/** Seconds added to a deadline: the block the call makes is stamped at inclusion, a moment after the run's own clock reads it. */
export const CLOCK_MARGIN_SECONDS = 2;

const ledgerAbi: Abi = loadAllArtifacts().HandLedger.abi;

/** Pure: seconds still to wait before a call gated by `lastProgress + timeoutSeconds` is safe to send; 0 when it is. */
export function secondsLeft(lastProgress: number, timeoutSeconds: number, nowSeconds: number): number {
  return Math.max(0, Math.ceil(lastProgress + timeoutSeconds + CLOCK_MARGIN_SECONDS - nowSeconds));
}

/** Pure: how far the fork's clock must move so that the next block is at or past the deadline; 0 when the chain is already there. */
export function forkAdvanceSeconds(lastProgress: number, timeoutSeconds: number, latestBlockSeconds: number): number {
  return Math.max(0, lastProgress + timeoutSeconds - latestBlockSeconds + 1);
}

export interface RpcRequester {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

/** Fork only: moves the clock by `seconds` and mines one block, so the next call is stamped past a deadline. */
export async function advanceChainTime(rpc: RpcRequester, seconds: number): Promise<void> {
  if (!Number.isInteger(seconds) || seconds < 0) throw new Error(`cannot advance the chain's clock by ${seconds} s`);
  await rpc.request({ method: "evm_increaseTime", params: [seconds] });
  await rpc.request({ method: "evm_mine", params: [] });
}

/** The hand's last progress, in unix seconds (handMeta index 1). */
export async function lastProgressOf(client: PublicClient, deployment: Pick<Deployment, "ledger">, handId: bigint): Promise<number> {
  const meta = (await client.readContract({ address: deployment.ledger, abi: ledgerAbi, functionName: "handMeta", args: [handId] })) as readonly unknown[];
  return Number(meta[1]);
}

/** Now on the chain's own clock: the wall clock on the real chain, the latest block's stamp on the fork (whose clock may have been moved). */
export async function chainNowSeconds(mode: Mode, client: PublicClient): Promise<number> {
  if (mode === "real") return Math.floor(Date.now() / 1000);
  return Number((await client.getBlock()).timestamp);
}

export interface DeadlineWait {
  mode: Mode;
  client: PublicClient;
  /** The fork's test client; only the fork uses it. */
  rpc: RpcRequester;
  lastProgress: number;
  timeoutSeconds: number;
  sleep?: (ms: number) => Promise<void>;
}

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Returns when a call gated by `lastProgress + timeoutSeconds` can be sent. Real chain: sleeps wall-clock seconds (no block
 * is needed; the call makes it). Fork: moves the clock and mines one block.
 */
export async function waitForDeadline(w: DeadlineWait): Promise<void> {
  if (w.mode === "fork") {
    const latest = Number((await w.client.getBlock()).timestamp);
    const advance = forkAdvanceSeconds(w.lastProgress, w.timeoutSeconds, latest);
    if (advance > 0) await advanceChainTime(w.rpc, advance);
    return;
  }
  const sleep = w.sleep ?? sleepMs;
  for (let left = secondsLeft(w.lastProgress, w.timeoutSeconds, Date.now() / 1000); left > 0; left = secondsLeft(w.lastProgress, w.timeoutSeconds, Date.now() / 1000)) {
    await sleep(left * 1000);
  }
}
