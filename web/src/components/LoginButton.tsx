"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type MouseEvent } from "react";
import { ApiError } from "../lib/api";
import { safeNextPath } from "../lib/safeNext";
import { isConnectionError, isRequestPending, useSilentWallet,WALLET_PENDING_TEXT, WALLET_SILENT_TEXT } from "../lib/walletWait";
import { dropRemoteWallet } from "../lib/remoteWallet";
import { signInWithWallet, walletErrorText } from "../lib/wallet";
import { useAutoSignIn } from "../lib/useAutoSignIn";
import { useAppLink, useWalletHandoff, walletForSignIn } from "../lib/useWalletHandoff";
import { WalletHandoff } from "./WalletHandoff";

/**
 * `chainId` is the tables' chain, which the wallet is moved to before it signs; null leaves the wallet's network alone.
 * `signedIn` is for the button that offers to sign in with another account.
 */
export function LoginButton({ chainId, signedIn = false }: { chainId: number | null; signedIn?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState(0);
  const requests = useRef(0);
  const silent = useSilentWallet(request);
  const { handoff, handOff, connect, tapped, clear } = useWalletHandoff();
  const { appLink, takeLateWallet } = useAppLink({ connectsHere: true, chainId });
  // One sign-in at a time: the one that starts by itself and a press can meet.
  const signing = useRef(false);
  useAutoSignIn(onClick, { signedIn });

  async function onClick() {
    if (signing.current) return;
    signing.current = true;
    setError(null);
    clear();
    setBusy(true);
    let remote = false;
    try {
      const wallet = await walletForSignIn(null, () => {
        remote = true;
        setRequest(++requests.current);
        return connect();
      });
      const { provider } = wallet;
      if (!provider) {
        handOff();
        signing.current = false;
        setBusy(false);
        return;
      }
      const account = await signInWithWallet(provider, chainId, (waiting) => setRequest(waiting ? ++requests.current : 0));
      // Back to the page named by ?next= (a path on this site only), through /welcome when there is no username yet.
      const next = new URLSearchParams(window.location.search).get("next");
      router.replace(account.profile ? safeNextPath(next, "/") : next ? `/welcome?next=${encodeURIComponent(next)}` : "/welcome");
      router.refresh();
    } catch (cause) {
      // A connection MetaMask no longer answers on would fail every press: the next one makes a new one.
      if (remote && isConnectionError(cause)) void dropRemoteWallet();
      if (cause instanceof ApiError) setError(cause.message);
      else setError(isRequestPending(cause) ? WALLET_PENDING_TEXT : walletErrorText(cause, "Sign-in failed. Please try again."));
      setRequest(0);
      signing.current = false;
      setBusy(false);
    }
  }

  function onLinkTap(event: MouseEvent, link: string) {
    if (!takeLateWallet()) return tapped(link);
    // Inside a wallet's browser the link would only load this page again.
    event.preventDefault();
    void onClick();
  }

  return (
    <div>
      {appLink ? (
        <a className="btn" href={appLink} onClick={(event) => onLinkTap(event, appLink)} data-testid="login-button">
          Sign in with your wallet
        </a>
      ) : (
        <button type="button" className="btn" onClick={onClick} disabled={busy} data-testid="login-button">
          {busy ? "Waiting for your wallet…" : "Sign in with your wallet"}
        </button>
      )}
      {silent ? <p role="status">{WALLET_SILENT_TEXT}</p> : null}
      <WalletHandoff handoff={handoff} />
      {error ? (
        <p className="error" role="alert" data-testid="login-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
