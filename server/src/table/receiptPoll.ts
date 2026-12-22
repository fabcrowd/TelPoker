// Waits for a receipt by asking for it again and again. A failed poll says nothing about the transaction, so it only
// slows the polling down; the timeout alone ends the wait.
import { safeReason } from "./types";

/** The slowest a poll gets while the RPC answers with errors (a rate limit, a dropped connection). */
export const MAX_POLL_BACKOFF_MS = 2_000;

export interface ReceiptPoll<T> {
  /** The receipt, or null while the transaction is not included. Rejects on any RPC error. */
  read: () => Promise<T | null>;
  pollMs: number;
  timeoutMs: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const sleepMs = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function pollReceipt<T>({ read, pollMs, timeoutMs, now = Date.now, sleep = sleepMs }: ReceiptPoll<T>): Promise<T> {
  const deadline = now() + timeoutMs;
  let interval = pollMs;
  let lastError = "";
  for (;;) {
    try {
      const receipt = await read();
      if (receipt !== null) return receipt;
      interval = pollMs;
      lastError = "";
    } catch (error) {
      interval = Math.max(pollMs, Math.min(interval * 2, MAX_POLL_BACKOFF_MS));
      lastError = `; the last poll failed: ${safeReason(error)}`;
    }
    const left = deadline - now();
    if (left <= 0) throw new Error(`no receipt after ${timeoutMs} ms${lastError}`);
    await sleep(Math.min(interval, left));
  }
}
