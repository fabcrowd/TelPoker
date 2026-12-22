import { isAddress, isHex, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

/** A seven-day key keeps a test session going without a renewal prompt. */
export const SESSION_KEY_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface KeyStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /** localStorage's own enumeration: pending candidates are found by their key prefix. */
  readonly length: number;
  key(index: number): string | null;
}

export function sessionKeyStorageKey(owner: Address, chainId: number, vault: Address): string {
  return `tp-session-key:${chainId}:${vault.toLowerCase()}:${owner.toLowerCase()}`;
}

/** The address of a private key, or null when the key is not a valid secp256k1 key (all zeros, above the curve order, wrong length). Never throws. */
export function accountOf(key: string): Address | null {
  if (!isHex(key) || key.length !== 66) return null;
  try {
    return privateKeyToAccount(key).address;
  } catch {
    return null;
  }
}

/** The stored key, or null. A stored value that is not a valid key is deleted and counts as missing. */
export function loadSessionKey(store: KeyStore, owner: Address, chainId: number, vault: Address): Hex | null {
  const name = sessionKeyStorageKey(owner, chainId, vault);
  const raw = store.getItem(name);
  if (raw === null) return null;
  if (accountOf(raw) !== null) return raw as Hex;
  store.removeItem(name);
  return null;
}

export const KEY_PENDING_NOTICE = "Still waiting for the chain to confirm your session key.";

/** The pending notice repeats on each refresh for this long after a request, then stops. */
export const PENDING_NOTICE_WINDOW_MS = 5 * 60 * 1000;

/** A candidate that the chain never showed is deleted on load after this long. */
export const PENDING_KEY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const pendingPrefix = (owner: Address, chainId: number, vault: Address): string => `${sessionKeyStorageKey(owner, chainId, vault)}:pending:`;

/** One slot per candidate address, so two tabs renewing at once never touch each other's candidate. */
export function pendingKeyStorageKey(owner: Address, chainId: number, vault: Address, candidate: Address): string {
  return `${pendingPrefix(owner, chainId, vault)}${candidate.toLowerCase()}`;
}

interface PendingEntry {
  slot: string;
  key: Hex;
  at: number;
}

function pendingEntries(store: KeyStore, owner: Address, chainId: number, vault: Address): PendingEntry[] {
  const prefix = pendingPrefix(owner, chainId, vault);
  const slots: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i);
    if (name !== null && name.startsWith(prefix)) slots.push(name);
  }
  const entries: PendingEntry[] = [];
  for (const slot of slots) {
    try {
      const parsed = JSON.parse(store.getItem(slot) ?? "null") as { key?: string; at?: number } | null;
      if (parsed && typeof parsed.key === "string" && accountOf(parsed.key) !== null && typeof parsed.at === "number") entries.push({ slot, key: parsed.key as Hex, at: parsed.at });
      else store.removeItem(slot);
    } catch {
      store.removeItem(slot);
    }
  }
  return entries;
}

/**
 * Generates a fresh candidate key and stores it in its own pending slot before the authorizing transaction, so a crash or a slow chain
 * cannot lose a key the chain may know. The real entry (the key that is authorized now) is not touched. The candidate becomes the real
 * entry only through `promotePendingKey` or `finishCandidate`.
 */
export function createSessionKey(store: KeyStore, owner: Address, chainId: number, vault: Address, nowMs: number = Date.now()): Hex {
  const key = generatePrivateKey();
  store.setItem(pendingKeyStorageKey(owner, chainId, vault, privateKeyToAccount(key).address), JSON.stringify({ key, at: nowMs }));
  return key;
}

/** Drops one candidate (the prompt was rejected or the transaction failed); the stored key and other tabs' candidates stay. */
export function discardPendingKey(store: KeyStore, owner: Address, chainId: number, vault: Address, candidate: Address): void {
  store.removeItem(pendingKeyStorageKey(owner, chainId, vault, candidate));
}

/**
 * Makes whichever pending candidate the chain shows as authorized the real key, and deletes pending candidates older than 24 hours that
 * the chain never showed. Returns the key that is real now (possibly null). Safe to call on every refresh.
 */
export function promotePendingKey(store: KeyStore, owner: Address, chainId: number, vault: Address, onChainKey: Address, nowMs: number = Date.now()): Hex | null {
  for (const entry of pendingEntries(store, owner, chainId, vault)) {
    if (isAddress(onChainKey) && accountOf(entry.key)?.toLowerCase() === onChainKey.toLowerCase()) {
      store.setItem(sessionKeyStorageKey(owner, chainId, vault), entry.key);
      store.removeItem(entry.slot);
    } else if (nowMs - entry.at > PENDING_KEY_MAX_AGE_MS) {
      store.removeItem(entry.slot);
    }
  }
  return loadSessionKey(store, owner, chainId, vault);
}

/** Whether a pending candidate younger than the notice window exists (the refresh then shows the waiting notice). */
export function hasFreshPendingKey(store: KeyStore, owner: Address, chainId: number, vault: Address, nowMs: number = Date.now()): boolean {
  return pendingEntries(store, owner, chainId, vault).some((entry) => nowMs - entry.at <= PENDING_NOTICE_WINDOW_MS);
}

/**
 * The wallet refresh's key step: promote the pending candidate the chain shows and prune the old ones. If storage fails during that step
 * (quota, privacy mode), the real key as loaded before it is returned, so a valid key never turns into "renew". Never throws.
 */
export function refreshStoredKey(store: KeyStore, owner: Address, chainId: number, vault: Address, onChainKey: Address, nowMs: number = Date.now()): Hex | null {
  let before: Hex | null = null;
  try {
    before = loadSessionKey(store, owner, chainId, vault);
  } catch {
    before = null;
  }
  try {
    return promotePendingKey(store, owner, chainId, vault, onChainKey, nowMs);
  } catch {
    return before;
  }
}

/**
 * Ends one candidate's transaction. Rejected or failed: delete it. Included or unknown and the chain shows it: promote it. Anything else
 * (no receipt yet, the chain unreadable, the chain not showing it yet): keep it pending, and the next refresh promotes it later.
 * Returns whether the candidate is still pending.
 */
export function finishCandidate(
  store: KeyStore,
  owner: Address,
  chainId: number,
  vault: Address,
  candidate: Hex,
  outcome: "included" | "rejected" | "failed" | "unknown",
  onChainKey: Address | null,
  nowMs: number = Date.now(),
): { pending: boolean; silent: boolean } {
  const address = privateKeyToAccount(candidate).address;
  if (outcome === "rejected" || outcome === "failed") {
    discardPendingKey(store, owner, chainId, vault, address);
    return { pending: false, silent: false };
  }
  if (onChainKey !== null && onChainKey.toLowerCase() === address.toLowerCase()) {
    promotePendingKey(store, owner, chainId, vault, onChainKey, nowMs);
    return { pending: false, silent: false };
  }
  // Included but the chain shows another key: either another request won, or the public reader still lags the wallet's node. The two
  // cannot be told apart here, so the candidate stays (a refresh promotes it, or the 24 hour rule deletes it) and the player is told nothing.
  return { pending: true, silent: outcome === "included" && onChainKey !== null };
}

export type SessionKeyDecision =
  /** Nothing authorized on chain yet: the first deposit uses depositAndAuthorize. */
  | "first-time"
  | "ready"
  | "missing"
  | "expired"
  | "mismatch";

export interface SessionKeyFacts {
  stored: Hex | null;
  onChainKey: Address;
  onChainExpiry: bigint;
  nowSeconds: number;
}

export function decideSessionKey(facts: SessionKeyFacts): SessionKeyDecision {
  const { stored, onChainKey, onChainExpiry, nowSeconds } = facts;
  if (onChainKey.toLowerCase() === zeroAddress) return "first-time";
  if (stored === null) return "missing";
  if (onChainExpiry <= BigInt(nowSeconds)) return "expired";
  if (!isAddress(onChainKey) || accountOf(stored)?.toLowerCase() !== onChainKey.toLowerCase()) {
    return "mismatch";
  }
  return "ready";
}

/** Only a "ready" key may sign; every other decision shows the renewal button. */
export function needsRenewal(decision: SessionKeyDecision): boolean {
  return decision === "missing" || decision === "expired" || decision === "mismatch";
}
