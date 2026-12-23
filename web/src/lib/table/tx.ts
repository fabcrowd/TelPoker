import { numberToHex, type Hex } from "viem";
import { isUserRejection, REJECTED_MESSAGE, unpermittedError, withPermittedAccount, type Eip1193Provider } from "../wallet";
import type { CallData } from "./chain";
import { isBadPhaseRevert, isTooEarlyRevert, TOO_EARLY_MESSAGE, TURN_OVER_MESSAGE } from "./exits";
import { isRequestPending, WALLET_PENDING_TEXT } from "../walletWait";

export type TxStatus = "sent" | "included" | "failed";

export interface TxRecord {
  id: number;
  label: string;
  hash: Hex | null;
  status: TxStatus;
  message: string | null;
  /** The page has stopped watching for this record's receipt: it may never come (the wallet replaced the transaction). */
  unwatched?: boolean;
  /** The call this record was sent for, the same object the sender passed in, so the sender can find its own record. */
  call?: CallData;
}

/**
 * How a wallet transaction ended. "rejected": the player refused the prompt. "failed": the wallet could not send it, or the chain
 * mined it with status 0. "included": a successful receipt. "unknown": no receipt within the wait (or the receipt could not be read),
 * so the transaction may still land.
 */
export type TxOutcome = "included" | "rejected" | "failed" | "unknown";

const POLL_MS = 1500;
/** After this long without a receipt the wait is called out as pending and polled more slowly: a block here can take over six minutes. */
const SLOW_AFTER_MS = 2 * 60 * 1000;
const SLOW_POLL_MS = 5000;
/** How long a sent transaction is watched for its receipt, and so how long a stored one is worth restoring. */
export const TRACK_MS = 20 * 60 * 1000;
const PENDING_MESSAGE = "Still pending on the chain.";
/** The wallet threw, but it may have broadcast the transaction first, so the record never says "failed". */
const UNCONFIRMED_MESSAGE = "The wallet did not confirm. Check your wallet's activity.";

/** Sends one wallet transaction and reports its status until the receipt arrives. Receipts are read through `reader` (the page's read client, readClient.ts). */
export async function sendAndTrack(
  provider: Eip1193Provider,
  from: string,
  call: CallData,
  report: (update: Pick<TxRecord, "hash" | "status" | "message" | "unwatched">) => void,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  reader: Eip1193Provider = provider,
): Promise<TxOutcome> {
  let hash: Hex;
  try {
    // A reconnection may share another account; this transaction is the signed-in player's, so it is sent from no other.
    hash = await withPermittedAccount(provider, from, async (account) => {
      if (account.toLowerCase() !== from.toLowerCase()) throw unpermittedError();
      return (await provider.request({
        method: "eth_sendTransaction",
        params: [{ from, to: call.to, data: call.data, ...(call.value !== undefined ? { value: numberToHex(call.value) } : {}), ...(call.gas !== undefined ? { gas: numberToHex(call.gas) } : {}) }],
      })) as Hex;
    });
  } catch (cause) {
    const outcome = sendFailureOutcome(cause);
    if (outcome === "unknown") report({ hash: null, status: "sent", message: UNCONFIRMED_MESSAGE });
    else report({ hash: null, status: "failed", message: outcome === "rejected" ? REJECTED_MESSAGE : isRequestPending(cause) ? WALLET_PENDING_TEXT : isTooEarlyRevert(cause) ? TOO_EARLY_MESSAGE : isBadPhaseRevert(cause) ? TURN_OVER_MESSAGE : describeFailure(cause) });
    return outcome;
  }
  report({ hash, status: "sent", message: null });
  return watchReceipt(hash, report, sleep, reader);
}

/** The second half of `sendAndTrack`, also used for a transaction restored after a reload: `waitedMs` is how long ago that one was sent. */
export async function watchReceipt(
  hash: Hex,
  report: (update: Pick<TxRecord, "hash" | "status" | "message" | "unwatched">) => void,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  reader: Eip1193Provider,
  waitedMs = 0,
): Promise<TxOutcome> {
  let toldPending = false;
  for (let waited = waitedMs; waited < TRACK_MS; ) {
    let receipt: { status?: string } | null = null;
    try {
      receipt = (await reader.request({ method: "eth_getTransactionReceipt", params: [hash] })) as { status?: string } | null;
    } catch {
      // A read that failed says nothing about the transaction: keep polling, and end as "unknown" if it never answers.
    }
    if (receipt) {
      const ok = receipt.status === "0x1";
      report({ hash, status: ok ? "included" : "failed", message: ok ? null : "The chain rejected this transaction." });
      return ok ? "included" : "failed";
    }
    const slow = waited >= SLOW_AFTER_MS;
    if (slow && !toldPending) {
      toldPending = true;
      report({ hash, status: "sent", message: PENDING_MESSAGE });
    }
    const step = slow ? SLOW_POLL_MS : POLL_MS;
    await sleep(step);
    waited += step;
  }
  report({ hash, status: "sent", message: `${PENDING_MESSAGE} Check the explorer link.`, unwatched: true });
  return "unknown";
}

/** EIP-1193 / JSON-RPC codes a wallet gives for a refusal before anything was broadcast. */
const PRE_BROADCAST_CODES = new Set([4100, 4200, 4900, 4901, -32602]);

/**
 * Why `eth_sendTransaction` threw. Only 4001 is a refusal by the player ("rejected"). A code that names a pre-broadcast refusal is
 * "failed". Any other throw (a timeout, a dropped connection) may have come after the wallet broadcast, so it is "unknown".
 */
export function sendFailureOutcome(cause: unknown): "rejected" | "failed" | "unknown" {
  if (isUserRejection(cause)) return "rejected";
  // An earlier request is still open in the wallet, so this one was never taken up.
  if (isRequestPending(cause)) return "failed";
  const code = typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (isTooEarlyRevert(cause) || isBadPhaseRevert(cause)) return "failed";
  return typeof code === "number" && PRE_BROADCAST_CODES.has(code) ? "failed" : "unknown";
}

export function describeFailure(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : typeof cause === "object" && cause !== null ? String((cause as { message?: unknown }).message ?? "") : "";
  return text.trim() === "" ? "The wallet could not send this transaction." : text.slice(0, 200);
}

export function explorerTxUrl(explorerUrl: string | null, hash: Hex | null): string | null {
  if (explorerUrl === null || hash === null) return null;
  return `${explorerUrl.replace(/\/+$/, "")}/tx/${hash}`;
}
