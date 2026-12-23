"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { isRequestPending, useSilentWallet, WALLET_PENDING_TEXT, WALLET_SILENT_TEXT } from "../lib/walletWait";
import { NO_WALLET_MESSAGE, resolveWallet, signInWithWallet, walletErrorText } from "../lib/wallet";

/** `chainId` is the tables' chain, which the wallet is moved to before it signs; null leaves the wallet's network alone. */
export function LoginButton({ chainId }: { chainId: number | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState(0);
  const requests = useRef(0);
  const silent = useSilentWallet(request);

  async function onClick() {
    setError(null);
    setBusy(true);
    try {
      const { provider } = await resolveWallet();
      if (!provider) {
        setError(NO_WALLET_MESSAGE);
        setBusy(false);
        return;
      }
      const account = await signInWithWallet(provider, chainId, (waiting) => setRequest(waiting ? ++requests.current : 0));
      router.replace(account.profile ? "/" : "/welcome");
      router.refresh();
    } catch (cause) {
      if (cause instanceof ApiError) setError(cause.message);
      else setError(isRequestPending(cause) ? WALLET_PENDING_TEXT : walletErrorText(cause, "Sign-in failed. Please try again."));
      setRequest(0);
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn" onClick={onClick} disabled={busy} data-testid="login-button">
        {busy ? "Waiting for your wallet…" : "Sign in with your wallet"}
      </button>
      {silent ? <p role="status">{WALLET_SILENT_TEXT}</p> : null}
      {error ? (
        <p className="error" role="alert" data-testid="login-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
