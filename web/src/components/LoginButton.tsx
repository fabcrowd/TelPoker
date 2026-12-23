"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError } from "../lib/api";
import { NO_WALLET_MESSAGE, resolveWallet, signInWithWallet, walletErrorText } from "../lib/wallet";

/** `chainId` is the tables' chain, which the wallet is moved to before it signs; null leaves the wallet's network alone. */
export function LoginButton({ chainId }: { chainId: number | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      const account = await signInWithWallet(provider, chainId);
      router.replace(account.profile ? "/account" : "/welcome");
      router.refresh();
    } catch (cause) {
      if (cause instanceof ApiError) setError(cause.message);
      else setError(walletErrorText(cause, "Sign-in failed. Please try again."));
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn" onClick={onClick} disabled={busy} data-testid="login-button">
        {busy ? "Waiting for your wallet…" : "Sign in with your wallet"}
      </button>
      {error ? (
        <p className="error" role="alert" data-testid="login-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
