import { WalletRequestPendingError } from "@telcoinpoker/shared";
import { numberToHex, type Address, type Hex } from "viem";
import { isUserRejection, REJECTED_MESSAGE, unpermittedError, withPermittedAccount, type Eip1193Provider } from "../wallet";
import { transactionNonce, wasReplaced, type CallData } from "./chain";
import { isBadPhaseRevert, isTooEarlyRevert, TOO_EARLY_MESSAGE, TURN_OVER_MESSAGE } from "./exits";
import { CHECK_MS, REPLACED_CHECKS } from "./useEndedWithdrawals";
import { isRequestPending, WALLET_PENDING_TEXT } from "../walletWait";

export const TX_REPLACED = "Your transaction was canceled or replaced in your wallet.";
/** For money coming in: a sped-up transaction is a replacement that does move the money, so sending again could pay twice. */
export const TX_REPLACED_MONEY_IN = `${TX_REPLACED} Check your lobby balance before you send it again.`;
/** A wallet asked for a nonce may never answer, and the receipt polling waits on the question. */
const WALLET_NONCE_WAIT_MS = 4000;
/** A send waits no longer than this for the reader's gas estimate. */
const GAS_ESTIMATE_WAIT_MS = 4000;
/** Half as much again: the state can move between the estimate and inclusion, and unused gas is not charged. */
const withGasMargin = (estimate: bigint): bigint => (estimate * 3n) / 2n;

/**
 * The gas limit to name for a call, from the reader's own estimate. A wallet whose own estimate fails shows no fee; MetaMask uses a
 * named limit as it is given and then does not depend on its own estimate. Null when the reader cannot tell in time, or the call would revert: the wallet then does as it always did.
 */
export async function gasLimitFor(reader: Eip1193Provider, from: string, call: CallData): Promise<bigint | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => void (timer = setTimeout(() => done(null), GAS_ESTIMATE_WAIT_MS)));
    const params = [{ from, to: call.to, data: call.data, ...(call.value !== undefined ? { value: numberToHex(call.value) } : {}) }];
    const answer: unknown = await Promise.race([reader.request({ method: "eth_estimateGas", params }), late]);
    if (typeof answer !== "string" || !/^0x[0-9a-f]+$/i.test(answer)) return null;
    const estimate = BigInt(answer);
    return estimate > 0n ? withGasMargin(estimate) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Deposits and key requests, by the labels the cashier and renewKey.ts give them. */
export const isMoneyIn = (label: string): boolean => label.startsWith("Add ") || label === "Renew session key";

export const EARLIER_WITHDRAW_LABEL = "Withdraw from earlier vault";
/** The transactions of a seat at an earlier deployment. The panel adds which seat, so that a record restored after a reload is matched to it. */
export const EARLIER_SEAT_LABELS = {
  leave: "Leave seat at earlier table",
  timeout: "Time out turn at earlier table",
  void: "Void hand at earlier table",
  force: "Force exit from earlier table",
} as const;
/**
 * Exits and money out that are watched for being canceled or replaced in the wallet: each locks its button while it is pending, and such a
 * transaction never gets a receipt. The watch goes on, and marks the record `unwatched`, which frees the button.
 */
export const isWatchedExit = (label: string): boolean =>
  label === "Withdraw" || label === EARLIER_WITHDRAW_LABEL || Object.values(EARLIER_SEAT_LABELS).some((base) => label.startsWith(base));

/** What it takes to tell that a transaction was canceled or replaced in the wallet, and so will never get a receipt. */
export interface ReplacementWatch {
  owner: Address;
  /** Null until the node has told it; it cannot any more once it has dropped the transaction. */
  nonce: number | null;
  onNonce: (nonce: number) => void;
  /** Asked for the nonce when the reader's node does not serve the transaction: a wallet knows the one it sent. */
  wallet: Eip1193Provider;
  /** For a withdrawal: a replacement only marks the record unwatched, which frees its guard. Its messages and receipt polling go on. */
  keepWatching?: boolean;
}

/** The nonce from the reader, or else from the wallet; null when neither tells it. */
async function nonceOf(reader: Eip1193Provider, wallet: Eip1193Provider, hash: Hex): Promise<number | null> {
  const read = await transactionNonce(reader, hash).catch(() => null);
  if (read !== null) return read;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => void (timer = setTimeout(() => done(null), WALLET_NONCE_WAIT_MS)));
    return await Promise.race([transactionNonce(wallet, hash), late]);
  } finally {
    clearTimeout(timer);
  }
}

export type TxStatus = "sent" | "included" | "failed";

export interface TxRecord {
  id: number;
  label: string;
  hash: Hex | null;
  status: TxStatus;
  message: string | null;
  /** The account it was sent from, lowercase: a list shows only the records of the account it is for. */
  account?: string;
  /** The page has stopped watching for this record's receipt: it may never come (the wallet replaced the transaction). */
  unwatched?: boolean;
  /** The call this record was sent for, the same object the sender passed in, so the sender can find its own record. */
  call?: CallData;
  /** The wei a withdrawal sends. */
  amount?: bigint;
  /** When the wallet returned the hash, ms; only on records restored after a reload. */
  sentAt?: number;
  /** Money coming in that the MetaMask app may still be holding: it locks a second send, although there is no hash. */
  open?: boolean;
  /** The record of the lock this send holds (`walletWait.ts`). */
  lockId?: string;
}

// What the list says of a deposit that the MetaMask app may still be holding. The page never sends it again by itself.

export const STILL_OPEN_TEXT = "Still open in your wallet. Answer it in MetaMask; this page is watching for it.";
export const OPEN_SENT_TEXT = "Your wallet sent a transaction. Check your lobby balance before you add again.";
export const MAYBE_OPEN_TEXT = "This request may still be waiting in MetaMask. Decline it there, or check your lobby balance, before you press Add again.";

export async function countOf(reader: Eip1193Provider, account: string, block: "pending" | "latest"): Promise<number | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => void (timer = setTimeout(() => done(null), WALLET_NONCE_WAIT_MS)));
    const answer: unknown = await Promise.race([reader.request({ method: "eth_getTransactionCount", params: [account, block] }), late]);
    return typeof answer === "string" && /^0x[0-9a-f]+$/i.test(answer) ? Number(answer) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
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
  /** Given, the transaction is also watched for being replaced; called with its nonce once that is known. */
  onNonce?: (nonce: number) => void,
  keepWatching = false,
  /** What the record says when the wallet reports a refusal. */
  rejectedMessage: string = REJECTED_MESSAGE,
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
    else report({ hash: null, status: "failed", message: outcome === "rejected" ? rejectedMessage : isOpenInWallet(cause) ? WALLET_PENDING_TEXT : isTooEarlyRevert(cause) ? TOO_EARLY_MESSAGE : isBadPhaseRevert(cause) ? TURN_OVER_MESSAGE : describeFailure(cause) });
    return outcome;
  }
  report({ hash, status: "sent", message: null });
  return watchReceipt(hash, report, sleep, reader, 0, onNonce && { owner: from as Address, nonce: null, onNonce, wallet: provider, keepWatching });
}

/** The second half of `sendAndTrack`, also used for a transaction restored after a reload: `waitedMs` is how long ago that one was sent. */
export async function watchReceipt(
  hash: Hex,
  report: (update: Pick<TxRecord, "hash" | "status" | "message" | "unwatched">) => void,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  reader: Eip1193Provider,
  waitedMs = 0,
  watch?: ReplacementWatch,
): Promise<TxOutcome> {
  let toldPending = false;
  let nonce = watch?.nonce ?? null;
  let replacedChecks = 0;
  let checkAt = waitedMs;
  let replaced = false;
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
    // The same rule as for withdrawals (useEndedWithdrawals.ts): the owner's nonce has passed this one's, several checks in a row.
    if (watch !== undefined && !replaced && waited >= checkAt) {
      checkAt = waited + CHECK_MS;
      try {
        if (nonce === null) {
          nonce = await nonceOf(reader, watch.wallet, hash);
          if (nonce !== null) watch.onNonce(nonce);
        }
        replacedChecks = nonce !== null && (await wasReplaced(reader, watch.owner, hash, nonce)) ? replacedChecks + 1 : 0;
      } catch {
        // A read that failed settles nothing: the next check asks again.
      }
      if (replacedChecks >= REPLACED_CHECKS) {
        if (!watch.keepWatching) {
          report({ hash, status: "sent", message: TX_REPLACED_MONEY_IN, unwatched: true });
          return "unknown";
        }
        replaced = true;
        report({ hash, status: "sent", message: toldPending ? PENDING_MESSAGE : null, unwatched: true });
      }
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
 * On a send, -32002 alone proves nothing: a node may use it for other failures, after the wallet broadcast. Only the wallet saying that a
 * request is already pending does.
 */
function isOpenInWallet(cause: unknown): boolean {
  if (cause instanceof WalletRequestPendingError) return true;
  const message = (cause as { message?: unknown } | null)?.message;
  return isRequestPending(cause) && typeof message === "string" && /already pending/i.test(message);
}

/**
 * Why `eth_sendTransaction` threw. Only 4001 is a refusal by the player ("rejected"). A code that names a pre-broadcast refusal is
 * "failed". Any other throw (a timeout, a dropped connection) may have come after the wallet broadcast, so it is "unknown".
 */
export function sendFailureOutcome(cause: unknown): "rejected" | "failed" | "unknown" {
  if (isUserRejection(cause)) return "rejected";
  // An earlier request is still open in the wallet, so this one was never taken up.
  if (isOpenInWallet(cause)) return "failed";
  const code = typeof cause === "object" && cause !== null ? (cause as { code?: unknown }).code : undefined;
  if (isTooEarlyRevert(cause) || isBadPhaseRevert(cause)) return "failed";
  return typeof code === "number" && PRE_BROADCAST_CODES.has(code) ? "failed" : "unknown";
}

export function describeFailure(cause: unknown): string {
  const text = cause instanceof Error ? cause.message : typeof cause === "object" && cause !== null ? String((cause as { message?: unknown }).message ?? "") : "";
  return text.trim() === "" ? "The wallet could not send this transaction." : text.slice(0, 200);
}

export { explorerTxUrl } from "./explorer";
