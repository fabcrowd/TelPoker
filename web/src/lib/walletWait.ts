// A wallet request can stay open for ever: a phone wallet often shows no popup. It is never cancelled or sent again, the page only says where to look.
import { useEffect, useState } from "react";

export const WALLET_SILENT_MS = 8_000;
export const WALLET_SILENT_TEXT = "No request on your screen? Open your wallet app and look for it there.";
export const WALLET_PENDING_TEXT = "Your wallet already has a request open. Open your wallet app and answer it.";
export const WAITING_LABEL = "Waiting for your wallet…";
const REQUEST_PENDING = -32002;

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
