import type { Hex } from "viem";

/** A sent transaction the chain has not answered yet, kept so that a reloaded page (a phone coming back from the wallet app) still shows it. */
export interface PendingTx {
  hash: Hex;
  label: string;
  chainId: number;
  account: string;
  /** When the wallet returned the hash, ms. */
  sentAt: number;
  /** Kept once the node has told it, because a node that dropped a replaced transaction cannot tell it to the reloaded page. */
  nonce?: number;
  /** A withdrawal's amount in wei, as a decimal string, so a reloaded page can refuse to send it twice. Records without it lock nothing. */
  amount?: string;
}

const storageKey = (chainId: number, account: string): string => `tp-pending-tx:${chainId}:${account.toLowerCase()}`;

/** The stored records of this account on this chain. Storage that is missing, blocked or full reads as empty and is never an error. */
function read(chainId: number, account: string): PendingTx[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(chainId, account)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    // Anything can be in storage: a malformed record is left out, and checking it never turns a value into a string.
    return (parsed as Partial<PendingTx>[]).filter(
      (t): t is PendingTx =>
        typeof t?.hash === "string" &&
        /^0x[0-9a-fA-F]{64}$/.test(t.hash) &&
        typeof t.label === "string" &&
        Number.isFinite(t.sentAt) &&
        t.chainId === chainId &&
        typeof t.account === "string" &&
        t.account.toLowerCase() === account.toLowerCase() &&
        (t.nonce === undefined || (Number.isSafeInteger(t.nonce) && t.nonce >= 0)) &&
        (t.amount === undefined || (typeof t.amount === "string" && /^\d+$/.test(t.amount))),
    );
  } catch {
    return [];
  }
}

function write(chainId: number, account: string, list: PendingTx[]): void {
  try {
    if (list.length === 0) localStorage.removeItem(storageKey(chainId, account));
    else localStorage.setItem(storageKey(chainId, account), JSON.stringify(list));
  } catch {
    // Without storage the list lives as long as the page does, as before.
  }
}

/** Keeps the first record of a hash, so its age counts from when it was sent. */
export function rememberPending(tx: PendingTx): void {
  const list = read(tx.chainId, tx.account);
  if (!list.some((t) => t.hash === tx.hash)) write(tx.chainId, tx.account, [...list, tx]);
}

export function rememberNonce(chainId: number, account: string, hash: Hex, nonce: number): void {
  write(chainId, account, read(chainId, account).map((t) => (t.hash === hash ? { ...t, nonce } : t)));
}

export function forgetPending(chainId: number, account: string, hash: Hex): void {
  write(chainId, account, read(chainId, account).filter((t) => t.hash !== hash));
}

/** A time further ahead than this is no clock correction: the record is not believed. */
const MAX_AHEAD_MS = 24 * 60 * 60 * 1000;

/** The records still within `maxAgeMs`, newest first. Older ones are deleted. */
export function loadPending(chainId: number, account: string, maxAgeMs: number, nowMs: number = Date.now()): PendingTx[] {
  const stored = read(chainId, account);
  // A time ahead of now means the clock was set back: the record counts from now, once, or its locks would last as long as the jump.
  const fresh = stored.filter((t) => nowMs - t.sentAt < maxAgeMs && t.sentAt - nowMs <= MAX_AHEAD_MS).map((t) => (t.sentAt > nowMs ? { ...t, sentAt: nowMs } : t));
  if (fresh.length !== stored.length || stored.some((t) => t.sentAt > nowMs)) write(chainId, account, fresh);
  return fresh.sort((a, b) => b.sentAt - a.sentAt);
}
