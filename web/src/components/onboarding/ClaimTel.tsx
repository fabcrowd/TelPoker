"use client";

import { ADIRI_FAUCET_URL, parseWeiString, type TelcoinNetwork } from "@telcoinpoker/shared";
import { useState } from "react";
import { OUT_FOR_TODAY, refusalText, sendClaim } from "../../lib/onboarding/claim";
import type { Onboarding } from "../../lib/onboarding/useOnboarding";
import { amountLabel, walletNote, withWalletNote } from "../../lib/table/amounts";
import { explorerTxUrl } from "../../lib/table/tx";
import styles from "./GetStarted.module.css";

/** The claim button, what became of it, and the public faucet wherever this server has nothing to send. */
export function ClaimTel({ onboarding, signedIn, network }: { onboarding: Onboarding; signedIn: boolean; network: TelcoinNetwork }) {
  const { faucet, claimed, reloadFaucet } = onboarding;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function claim(): Promise<void> {
    setBusy(true);
    setRefusal(null);
    try {
      claimed(await sendClaim());
      setSent(true);
    } catch (error) {
      setRefusal(refusalText(error));
      reloadFaucet();
    } finally {
      setBusy(false);
    }
  }

  const earlier = faucet?.claim ?? null;
  const amount = earlier ? amountLabel(earlier.amountWei) : faucet && parseWeiString(faucet.amountWei) > 0n ? amountLabel(faucet.amountWei) : null;
  const out = faucet !== null && faucet.enabled && !faucet.available && earlier === null;
  const canClaim = signedIn && faucet !== null && faucet.enabled && faucet.available && earlier === null;
  const link = earlier ? explorerTxUrl(network.blockExplorerUrls?.[0] ?? null, earlier.txHash) : null;
  const paid = earlier ? withWalletNote(earlier.amountWei) : null;
  const words = earlier ? (sent ? `Sent ${paid}.` : `This account has already claimed its ${paid}.`) : out ? OUT_FOR_TODAY : refusal;
  return (
    <>
      {/* Always in the page, so a screen reader hears what changes in it. */}
      <p role="status" aria-live="polite" className={styles.claimStatus}>
        {words}
      </p>
      {canClaim && walletNote(faucet.amountWei) !== null ? <p>{withWalletNote(faucet.amountWei)}</p> : null}
      <div className={styles.actions}>
        {canClaim ? (
          <button type="button" className="btn" onClick={() => void claim()} disabled={busy}>
            {busy ? "Sending your test TEL…" : `Claim ${amount}`}
          </button>
        ) : null}
        {link ? (
          <a className={styles.link} href={link} target="_blank" rel="noopener noreferrer">
            See the transaction
          </a>
        ) : null}
        {faucet !== null && (!faucet.enabled || out || onboarding.states.tel === "attention") ? (
          <a className="btn btn-secondary" href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
            Get test TEL at the Adiri faucet
          </a>
        ) : null}
      </div>
    </>
  );
}
