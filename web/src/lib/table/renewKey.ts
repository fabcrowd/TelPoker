import { privateKeyToAccount } from "viem/accounts";
import { authorizeCall, sessionKeyOf, type ChainContext } from "./chain";
import { createSessionKey, finishCandidate, KEY_PENDING_NOTICE, SESSION_KEY_TTL_SECONDS } from "./sessionKey";
import type { TxOutcome } from "./tx";
import type { TxList } from "./useTxList";

export { KEY_PENDING_NOTICE } from "./sessionKey";

/**
 * Runs a wallet transaction that authorizes a new session key. The candidate is kept in its own pending slot and becomes the stored key
 * only when the chain shows it. A rejected prompt or a failed transaction deletes only this candidate and leaves the old key. When the
 * outcome is not known (no receipt in time, the chain unreadable, not shown yet) the candidate stays, the player is told, and the next
 * refresh promotes it once the chain shows it.
 */
export async function withCandidateKey(
  chain: ChainContext,
  account: `0x${string}`,
  run: (candidate: `0x${string}`) => Promise<TxOutcome>,
  notify: (text: string) => void = () => undefined,
): Promise<boolean> {
  // One request at a time for every entry point (the prompt's button and the cashier): a second click makes no second candidate.
  const started = Date.now();
  if (requestBusy(inFlightSince, started)) {
    notify(KEY_BUSY_NOTICE);
    return false;
  }
  // A request that is still unresolved after the timeout is abandoned: its candidate stays pending and the normal refresh settles it.
  inFlightSince = started;
  const token = ++guardToken;
  try {
    return await runWithCandidate(chain, account, run, notify);
  } finally {
    if (token === guardToken) inFlightSince = null;
  }
}

/** A wallet prompt that has not answered after this long is treated as lost, so a new request may start. */
export const KEY_REQUEST_TIMEOUT_MS = 3 * 60 * 1000;

/** Whether a request started at `since` (ms, or null for none) still blocks a new one at `now`. The cashier's busy flag uses the same rule. */
export function requestBusy(since: number | null, now: number): boolean {
  return since !== null && now - since < KEY_REQUEST_TIMEOUT_MS;
}

let inFlightSince: number | null = null;
let guardToken = 0;
export const KEY_BUSY_NOTICE = "A session key request is already waiting for your wallet.";

/** Test hook: clears the in-flight guard. */
export function resetKeyRequestGuard(): void {
  inFlightSince = null;
  guardToken++;
}

async function runWithCandidate(
  chain: ChainContext,
  account: `0x${string}`,
  run: (candidate: `0x${string}`) => Promise<TxOutcome>,
  notify: (text: string) => void,
): Promise<boolean> {
  const { config } = chain;
  const key = createSessionKey(localStorage, account, config.chainId, config.contracts.playerVault);
  let outcome: TxOutcome = "unknown";
  try {
    outcome = await run(privateKeyToAccount(key).address);
  } catch {
    outcome = "unknown";
  }
  let onChainKey: `0x${string}` | null = null;
  if (outcome === "included" || outcome === "unknown") {
    try {
      onChainKey = (await sessionKeyOf(chain, account)).key;
    } catch {
      onChainKey = null;
    }
  }
  const { pending, silent } = finishCandidate(localStorage, account, config.chainId, config.contracts.playerVault, key, outcome, onChainKey);
  if (pending && !silent) notify(KEY_PENDING_NOTICE);
  return outcome === "included";
}

/** Makes a fresh session key and sends the wallet transaction that authorizes it. Only ever called from a button the player pressed. */
export async function renewSessionKey(txs: TxList, chain: ChainContext, account: `0x${string}`, notify?: (text: string) => void): Promise<boolean> {
  const expiry = BigInt(Math.floor(Date.now() / 1000) + SESSION_KEY_TTL_SECONDS);
  return withCandidateKey(chain, account, (candidate) => txs.runOutcome("Renew session key", authorizeCall(chain, candidate, expiry)), notify);
}
