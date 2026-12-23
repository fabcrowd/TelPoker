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
    return (parsed as Partial<PendingTx>[]).filter(
      (t): t is PendingTx =>
        typeof t?.hash === "string" &&
        typeof t.label === "string" &&
        typeof t.sentAt === "number" &&
        t.chainId === chainId &&
        typeof t.account === "string" &&
        t.account.toLowerCase() === account.toLowerCase(),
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

/** The records still within `maxAgeMs`, newest first. Older ones are deleted. */
export function loadPending(chainId: number, account: string, maxAgeMs: number, nowMs: number = Date.now()): PendingTx[] {
  const stored = read(chainId, account);
  const fresh = stored.filter((t) => nowMs - t.sentAt < maxAgeMs);
  if (fresh.length !== stored.length) write(chainId, account, fresh);
  return fresh.sort((a, b) => b.sentAt - a.sentAt);
}
