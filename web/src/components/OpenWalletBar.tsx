"use client";

import { useSyncExternalStore } from "react";
import { pendingAppLink, watchAppLink } from "../lib/remoteWallet";
import styles from "./OpenWalletBar.module.css";

export const APPROVE_LINK_TEXT = "Open MetaMask to approve";

/** The MetaMask link of the request that waits, or null. */
export function useAppApproveLink(): string | null {
  return useSyncExternalStore(watchAppLink, pendingAppLink, () => null);
}

/**
 * On every page, while a request waits in the MetaMask app: a link to tap, for a phone that did not open the app by itself. It stands
 * at the top, clear of the tab bar and of the table's action controls.
 */
export function OpenWalletBar() {
  const link = useAppApproveLink();
  return (
    <div className={link === null ? undefined : styles.bar} role="status">
      {link === null ? null : (
        <>
          <a className={`btn ${styles.open}`} href={link}>
            {APPROVE_LINK_TEXT}
          </a>
          <span>Then come back to this browser.</span>
        </>
      )}
    </div>
  );
}
