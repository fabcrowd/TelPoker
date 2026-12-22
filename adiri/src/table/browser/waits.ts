import type { Mode } from "../../mode.js";
import { RECEIPT_TIMEOUT_MS } from "../../signer.js";

/**
 * Pure: how long the runner waits for something a transaction has to bring about. The fork makes a block every second and
 * keeps its value; the real chain can go minutes without a block, so there the wait is at least the receipt timeout.
 */
export function chainWaitMs(mode: Mode, forkMs: number): number {
  return mode === "real" ? Math.max(forkMs, RECEIPT_TIMEOUT_MS) : forkMs;
}
