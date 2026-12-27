// A wallet request can stay open for ever: a phone wallet often shows no popup. It is never cancelled or sent again, the page only says where to look.
import { useEffect, useState } from "react";

export const WALLET_SILENT_MS = 8_000;
export const WALLET_SILENT_TEXT = "No request on your screen? Open your wallet app and look for it there.";
export const WALLET_PENDING_TEXT = "Your wallet already has a request open. Open your wallet app and answer it.";
export const WAITING_LABEL = "Waiting for your wallet…";
const REQUEST_PENDING = -32002;

/** MetaMask Connect gives a request 60 s, then fails it, although the player may still approve it in the app. */
export const APP_TIMEOUT_TEXT = "MetaMask did not answer in time. The request may still be open there: answer or decline it in MetaMask before you try again.";
/** The library's own failure, which carries no code of the wallet's. */
const INVOKE_FAILED = 53;

const messageOf = (cause: unknown): string => String((cause as { message?: unknown } | null)?.message ?? "");

export const isAppTimeout = (cause: unknown): boolean => /transport request timed out/i.test(messageOf(cause));

/** An error of the link to the MetaMask app itself: not a refusal, and not a failed request to our own server. */
export function isConnectionError(cause: unknown): boolean {
  const { code, rpcCode } = (cause ?? {}) as { code?: unknown; rpcCode?: unknown };
  if (rpcCode !== undefined) return false;
  return code === INVOKE_FAILED || isAppTimeout(cause) || /transport disconnect|not connected|no active session|session (request )?expired|handshake offer/i.test(messageOf(cause));
}

// The one lock on money in over the app connection. A record per chain and account is written before the request goes out, and every tab
// reads it at the press. It ends when its own request has a hash or was definitely refused, or by time: nothing else may end it, because
// the app can still approve a request that this page has given up on.

export const OPEN_SEND_MS = 3 * 60 * 1000;
const OPEN_PREFIX = "tp-open-send:";
/** An ended record is kept this long, so that a page loaded later can still say that the request may be waiting. */
const OPEN_KEPT_MS = 20 * 60 * 1000;

export interface OpenSend {
  /** Only the tab that wrote the record removes it. */
  id: string;
  label: string;
  /** When the button was pressed, ms. */
  since: number;
  /** The account's next nonce before the send; null when it was not read. */
  nonce: number | null;
  /** The nonce has risen since: something was sent. The lock stays. */
  sent?: boolean;
}

const openKey = (chainId: number, account: string): string => `${OPEN_PREFIX}${chainId}:${account.toLowerCase()}`;
/** Used where storage cannot be written: the lock then lives as long as the page. */
const unstored = new Map<string, string>();
const openWatchers = new Set<() => void>();

function readKey(key: string): OpenSend | null {
  try {
    const parsed = JSON.parse(unstored.get(key) ?? localStorage.getItem(key) ?? "null") as Partial<OpenSend> | null;
    if (typeof parsed?.id !== "string" || typeof parsed.label !== "string" || !Number.isFinite(parsed.since) || Date.now() - parsed.since! >= OPEN_KEPT_MS) return null;
    return { id: parsed.id, label: parsed.label, since: Math.min(parsed.since!, Date.now()), nonce: Number.isSafeInteger(parsed.nonce) ? parsed.nonce! : null, sent: parsed.sent === true };
  } catch {
    return null;
  }
}

function writeKey(key: string, send: OpenSend | null): void {
  unstored.delete(key);
  try {
    if (send === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(send));
  } catch {
    if (send !== null) unstored.set(key, JSON.stringify(send));
  }
  openWatchers.forEach((listener) => listener());
}

/** The account's record, live or ended. */
export const readOpenSend = (chainId: number, account: string): OpenSend | null => readKey(openKey(chainId, account));

export const isOpenSendLive = (send: OpenSend | null): boolean => send !== null && Date.now() - send.since < OPEN_SEND_MS;

/** True while any account has a live record: the connection must then not be dropped by the page itself. */
export function anyOpenSend(): boolean {
  try {
    const keys = [...unstored.keys(), ...Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? "")];
    return keys.some((key) => key.startsWith(OPEN_PREFIX) && isOpenSendLive(readKey(key)));
  } catch {
    return false;
  }
}

/** Writes this press's record, or answers null when a request is already open. Two tabs pressing at once cannot both pass. */
export async function takeOpenSend(chainId: number, account: string, label: string): Promise<OpenSend | null> {
  const key = openKey(chainId, account);
  const take = (): OpenSend | null => {
    if (isOpenSendLive(readKey(key))) return null;
    const send = { id: `${Date.now()}-${Math.random()}`, label, since: Date.now(), nonce: null };
    writeKey(key, send);
    return send;
  };
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  return locks ? locks.request(key, async () => take()) : take();
}

export function updateOpenSend(chainId: number, account: string, id: string, change: Partial<Pick<OpenSend, "nonce" | "sent">>): void {
  const send = readOpenSend(chainId, account);
  if (send?.id === id) writeKey(openKey(chainId, account), { ...send, ...change });
}

export function releaseOpenSend(chainId: number, account: string, id: string): void {
  if (readOpenSend(chainId, account)?.id === id) writeKey(openKey(chainId, account), null);
}

/** Changes made by this tab and, through the `storage` event, by others. */
export function watchOpenSends(listener: () => void): () => void {
  openWatchers.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    openWatchers.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The wallet's own error, or the one the shared network helper turns it into: nothing new was shown, signed or sent. */
export function isRequestPending(cause: unknown): boolean {
  const e = cause as { code?: unknown; name?: unknown; data?: { originalError?: { code?: unknown } } } | null;
  return e?.code === REQUEST_PENDING || e?.data?.originalError?.code === REQUEST_PENDING || e?.name === "WalletRequestPendingError";
}

/** True once the open request has had no answer for a while. `request` numbers the open request, 0 for none, so that each one is timed afresh. */
export function useSilentWallet(request: number): boolean {
  const [silent, setSilent] = useState(0);
  useEffect(() => {
    if (request === 0) return;
    const timer = setTimeout(() => setSilent(request), WALLET_SILENT_MS);
    return () => clearTimeout(timer);
  }, [request]);
  return request !== 0 && silent === request;
}
