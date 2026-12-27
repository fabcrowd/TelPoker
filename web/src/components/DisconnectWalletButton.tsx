"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiRequest } from "../lib/api";
import { isRemoteProvider } from "../lib/remoteWallet";
import { disconnectWallet, isUserRejection, REJECTED_MESSAGE, resolveWallet, walletErrorText } from "../lib/wallet";

/** Ends the site session and asks the wallet to forget this site, so the next sign-in can use another account. */
export function DisconnectWalletButton({ className }: { className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onClick() {
    setBusy(true);
    setError(null);
    try {
      const { provider } = await resolveWallet();
      // The app connection is left alone: revoking it ends the link, and the player disconnects in the wallet app.
      const result = provider && !isRemoteProvider(provider) ? await disconnectWallet(provider) : "revoked";
      await apiRequest<Record<string, never>>("/api/auth/logout", { method: "POST" });
      router.replace(result === "unsupported" ? "/login?wallet=manual" : "/login");
      router.refresh();
    } catch (cause) {
      setError(isUserRejection(cause) ? REJECTED_MESSAGE : walletErrorText(cause, "Could not disconnect your wallet."));
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className={className ?? "btn btn-secondary"} onClick={onClick} disabled={busy} data-testid="disconnect-wallet">
        {busy ? "Disconnecting…" : "Disconnect wallet"}
      </button>
      {error ? (
        <p className="error" role="alert" data-testid="disconnect-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
