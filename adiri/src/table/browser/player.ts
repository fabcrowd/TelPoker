import type { Browser, Page } from "@playwright/test";
import type { HandResultView } from "@telcoinpoker/shared";
import type { Address } from "viem";
import type { Mode } from "../../mode.js";
import type { PlayerWallet } from "./walletBridge.js";

/** One player: a Chrome instance, its page, and the wallet whose key stays in Node. */
export interface Player {
  /** The chain the page plays on: it sets how long a wait for a transaction may take (chainWaitMs). */
  mode: Mode;
  index: number;
  label: string;
  username: string;
  address: Address;
  browser: Browser;
  page: Page;
  wallet: PlayerWallet;
  /** Console errors, page errors and error frames of the game channel, for the failure report. */
  logs: string[];
  /** Every hand result the page received on its game channel, in order (captured by watchPage). */
  results?: HandResultView[];
}

/** Polls until fn returns a value other than undefined; throws with the label when the time runs out. */
export async function waitUntil<T>(label: string, timeoutMs: number, fn: () => Promise<T | undefined>, pollMs = 200): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
