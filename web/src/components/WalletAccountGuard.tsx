"use client";

import type { MyAccount } from "@telcoinpoker/shared";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PRACTICE_PATH, TABLE_PATH } from "../app/HideAtTable";
import { ApiError, apiRequest } from "../lib/api";
import { watchWalletEvents } from "../lib/table/pickProvider";
import { isWalletReconnecting, resolveWallet, type Eip1193Provider } from "../lib/wallet";
import { accountLeft, endSession } from "../lib/walletAccount";
import { watchForWallet } from "../lib/watchForWallet";
import styles from "./WalletAccountGuard.module.css";

const POLL_MS = 8000;
export const SIGNED_OUT_TEXT = "You were signed out because your wallet switched to another account. Sign in to continue with this one.";
export const DISCONNECTED_TEXT = "You were signed out because your wallet is locked or no longer shares an account with this site. Unlock it, or connect it again, and sign in.";

async function accountsOf(provider: Eip1193Provider): Promise<string[]> {
  return (await provider.request({ method: "eth_accounts" })) as string[];
}

async function whoIsSignedIn(): Promise<string | null> {
  try {
    return (await apiRequest<MyAccount>("/api/me")).data.address;
  } catch (cause) {
    if (cause instanceof ApiError && cause.code === "UNAUTHENTICATED") return null;
    throw cause;
  }
}

/**
 * Ends the session when the wallet switches away from the signed-in account, as the table does, and says why. The table page watches
 * this itself, because it has state of its own to drop.
 *
 * `me` is what the server rendered, and it can be out of date (the table signs in without rendering again): who is signed in is asked
 * of the server, and `me` only says whether the page has to be rendered again.
 */
export function WalletAccountGuard({ me }: { me: MyAccount | null }) {
  const router = useRouter();
  const path = usePathname() ?? "";
  const atTable = TABLE_PATH.test(path);
  const rendered = me?.address ?? null;
  const [signedOut, setSignedOut] = useState<"switched" | "locked" | null>(null);

  // The practice table promises a signed-out visitor that it never touches the wallet.
  const away = atTable || (rendered === null && PRACTICE_PATH.test(path));

  useEffect(() => {
    if (away) return;
    let live = true;
    let busy = false;
    let provider: Eip1193Provider | null = null;
    // Who the server last said is signed in: null for nobody, undefined until it has answered.
    let session: string | null | undefined;
    const check = async (poll = false): Promise<void> => {
      // A reconnection empties the account list for a moment.
      if (!provider || busy || isWalletReconnecting(provider)) return;
      busy = true;
      try {
        const accounts = await accountsOf(provider);
        if (!live) return;
        // A poll asks the server only when what it last said no longer fits the wallet.
        if (poll && session !== undefined && (session === null || accountLeft(session, accounts) === null)) return;
        session = await whoIsSignedIn();
        if (!live) return;
        const left = session === null ? null : accountLeft(session, accounts);
        if (session !== null && left !== null) {
          // A sign-in as the new account can finish between the two answers: the wallet is read again before the session ends.
          if (isWalletReconnecting(provider)) return;
          const now = await accountsOf(provider);
          const again = accountLeft(session, now);
          if (!live || again === null) return;
          if (!(await endSession())) return;
          session = null;
          setSignedOut(again);
          router.refresh();
          return;
        }
        if (session !== null) setSignedOut(null);
        // The page was rendered for someone else, or for nobody.
        if (session?.toLowerCase() !== rendered?.toLowerCase()) router.refresh();
      } catch {
        // A wallet or a server that does not answer is asked again at the next event or poll.
      } finally {
        busy = false;
      }
    };
    let timer: ReturnType<typeof setInterval> | undefined;
    let unwatch = (): void => undefined;
    // Some wallets, in some phone apps' browsers, announce themselves after the page has loaded.
    const stopLooking = watchForWallet(() => {
      void resolveWallet().then((found) => {
        if (!live || !found.provider) return;
        provider = found.provider;
        timer = setInterval(() => void check(true), POLL_MS);
        unwatch = watchWalletEvents(provider, () => void check());
        void check();
      });
    });
    return () => {
      live = false;
      stopLooking();
      clearInterval(timer);
      unwatch();
    };
  }, [away, path, rendered, router]);

  if (atTable) return null;
  // The status region stays in the page while it is empty, so that a screen reader hears what appears in it.
  return (
    <div role="status" className={signedOut ? `banner ${styles.notice}` : undefined}>
      {signedOut ? (
        <>
          <span>{signedOut === "locked" ? DISCONNECTED_TEXT : SIGNED_OUT_TEXT}</span>
          <button type="button" className="btn btn-secondary" onClick={() => setSignedOut(null)}>
            Dismiss
          </button>
        </>
      ) : null}
    </div>
  );
}
