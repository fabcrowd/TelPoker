"use client";

import { metaMaskDeepLink } from "@telcoinpoker/shared";
import { useCallback, useEffect, useState } from "react";
import { leavePage } from "./leavePage";
import { connectRemoteWallet, isRemoteProvider, loadRemoteWallet, remoteWalletUsable, setRemoteChain } from "./remoteWallet";
import { isHandheld, METAMASK_DOWNLOAD, signInAction, withSignInMarker } from "./signIn";
import { resolveWallet, type Eip1193Provider } from "./wallet";
import { walletInPage, watchForWallet } from "./watchForWallet";

/** How long a sign-in control waits to learn the table's chain before it falls back to the link. */
const CHAIN_WAIT_MS = 4_000;

const appLink = (): string => metaMaskDeepLink(withSignInMarker(window.location.href));

/**
 * `appLink` is the MetaMask link a sign-in button is to be, on a phone or tablet whose page has no wallet; null otherwise. It is
 * looked for when the button mounts, because a phone opens the app only for a link the person taps, not for a navigation after a
 * wait. `takeLateWallet` is for that tap: true when a wallet has come into the page since, and the control is a button again.
 * A button that `connectsHere` stays a button on a phone that can connect from its own browser: the library for that is loaded
 * once the wait for a wallet in the page has ended without one, so that a tap finds it there.
 */
export function useAppLink({ connectsHere = false, chainId = null, chainPending = false }: { connectsHere?: boolean; chainId?: number | null; chainPending?: boolean } = {}): {
  appLink: string | null;
  takeLateWallet: () => boolean;
  /** The chain is still on its way: a tap now would get the old link, so the control waits. */
  holding: boolean;
} {
  const [link, setLink] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    // The connection is made on the table's chain; with none known, the control stays the link.
    setRemoteChain(chainId);
    setHolding(false);
    if (!isHandheld(navigator)) return;
    if (connectsHere && chainPending && !gaveUp && !walletInPage()) {
      setLink(null);
      setHolding(true);
      const timer = setTimeout(() => setGaveUp(true), CHAIN_WAIT_MS);
      return () => clearTimeout(timer);
    }
    if (connectsHere && remoteWalletUsable()) {
      setLink(null);
      return watchForWallet(() => undefined, { onExpired: () => void loadRemoteWallet().catch(() => undefined) });
    }
    return watchForWallet(() => setLink(null), { onEmpty: () => setLink(appLink()) });
  }, [connectsHere, chainId, chainPending, gaveUp]);
  const takeLateWallet = useCallback((): boolean => {
    if (!walletInPage()) return false;
    setLink(null);
    return true;
  }, []);
  return { appLink: link, takeLateWallet, holding };
}

/** True on a phone whose page has no wallet and can connect from this browser on `chainId`: the steps and the setup check offer sign-in then. */
export function useConnectsHere(chainId: number | null): boolean {
  const [connects, setConnects] = useState(false);
  useEffect(() => {
    setRemoteChain(chainId);
    setConnects(chainId !== null && !walletInPage() && remoteWalletUsable());
  }, [chainId]);
  return connects;
}

/**
 * The wallet a sign-in press asks: the one already there, or else, on a phone that can, a connection made from this browser. `remote`
 * says it is that connection.
 */
export async function walletForSignIn(current: Eip1193Provider | null, connect: () => Promise<Eip1193Provider>): Promise<{ provider: Eip1193Provider | null; remote: boolean }> {
  const found = current ?? (await resolveWallet()).provider;
  const remote = remoteWalletUsable() && (!found || isRemoteProvider(found));
  return { provider: remote ? await connect() : found, remote };
}

/**
 * What the page shows after a press found no wallet. `link` on "install" is for a touch device that does not look like a phone
 * or tablet (a tablet asking for desktop sites): installing the app adds no wallet to its browser, so it needs the way in.
 */
export type WalletHandoffState = { action: "open-app" | "connect"; link: string } | { action: "install"; link: string | null };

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
  /** For a press on a phone that connects from this browser: the other ways in are shown at once, then MetaMask is asked. */
  const connect = useCallback((): Promise<Eip1193Provider> => {
    setHandoff({ action: "connect", link: appLink() });
    return connectRemoteWallet();
  }, []);
  return { handoff, handOff, connect, tapped, clear };
}
