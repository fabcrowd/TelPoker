"use client";

import { metaMaskDeepLink } from "@telcoinpoker/shared";
import { useCallback, useEffect, useState } from "react";
import { leavePage } from "./leavePage";
import { isHandheld, METAMASK_DOWNLOAD, signInAction, withSignInMarker } from "./signIn";
import { walletInPage, watchForWallet } from "./watchForWallet";

const appLink = (): string => metaMaskDeepLink(withSignInMarker(window.location.href));

/**
 * `appLink` is the MetaMask link a sign-in button is to be, on a phone or tablet whose page has no wallet; null otherwise. It is
 * looked for when the button mounts, because a phone opens the app only for a link the person taps, not for a navigation after a
 * wait. `takeLateWallet` is for that tap: true when a wallet has come into the page since, and the control is a button again.
 */
export function useAppLink(): { appLink: string | null; takeLateWallet: () => boolean } {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    if (!isHandheld(navigator)) return;
    return watchForWallet(() => setLink(null), { onEmpty: () => setLink(appLink()) });
  }, []);
  const takeLateWallet = useCallback((): boolean => {
    if (!walletInPage()) return false;
    setLink(null);
    return true;
  }, []);
  return { appLink: link, takeLateWallet };
}

/**
 * What the page shows after a press found no wallet. `link` on "install" is for a touch device that does not look like a phone
 * or tablet (a tablet asking for desktop sites): installing the app adds no wallet to its browser, so it needs the way in.
 */
export type WalletHandoffState = { action: "open-app"; link: string } | { action: "install"; link: string | null };

export function useWalletHandoff() {
  const [handoff, setHandoff] = useState<WalletHandoffState | null>(null);
  const clear = useCallback((): void => setHandoff(null), []);
  /** For a press of a sign-in button when the page has no wallet. */
  const handOff = useCallback((): void => {
    if (signInAction(false, isHandheld(navigator)) === "open-app") {
      const link = appLink();
      setHandoff({ action: "open-app", link });
      leavePage(link);
      return;
    }
    setHandoff({ action: "install", link: navigator.maxTouchPoints > 1 ? appLink() : null });
    window.open(METAMASK_DOWNLOAD, "_blank", "noopener,noreferrer");
  }, []);
  /** For a tap on the link itself, which leaves the page by its own means. */
  const tapped = useCallback((link: string): void => setHandoff({ action: "open-app", link }), []);
  return { handoff, handOff, tapped, clear };
}
