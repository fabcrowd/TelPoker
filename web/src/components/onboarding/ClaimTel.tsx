"use client";

import { ADIRI_FAUCET_URL, parseWeiString, type FaucetClaimView, type TelcoinNetwork } from "@telcoinpoker/shared";
import { useCallback, useState } from "react";
import { ApiError } from "../../lib/api";
import { onItsWay, OUT_FOR_TODAY, refusalText, sendClaim, STILL_ON_ITS_WAY } from "../../lib/onboarding/claim";
import { useClaimWatch } from "../../lib/onboarding/useClaimWatch";
import { claimOpen, type Faucet } from "../../lib/onboarding/useFaucet";
import { exactLabel, walletNote, withWalletNote } from "../../lib/table/amounts";
import { explorerTxUrl } from "../../lib/table/tx";
import { unitName } from "../../lib/unit";
import styles from "./GetStarted.module.css";

export interface ClaimTelProps extends Faucet {
  signedIn: boolean;
  network: TelcoinNetwork;
  /** The player has too little to play and has nothing left to claim here. */
  stuck: boolean;
}

/** The claim button, what became of it, and the public faucet wherever this server has nothing to send. */
export function ClaimTel({ faucet, claimed, reloadFaucet, signedIn, network, stuck }: ClaimTelProps) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const arrived = useCallback(
    (found: FaucetClaimView): void => {
      claimed(found);
      setSent(true);
    },
    [claimed],
  );
  const { watch, start } = useClaimWatch(arrived);

  async function claim(): Promise<void> {
    setBusy(true);
    setRefusal(null);
    try {
      arrived(await sendClaim());
    } catch (error) {
      // Sent but not confirmed: not a refusal, and the faucet's state is read by the watch.
      if (error instanceof ApiError && error.code === "FAUCET_PENDING") start();
      else {
        setRefusal(refusalText(error));
        reloadFaucet();
      }
    } finally {
      setBusy(false);
    }
  }

  const earlier = faucet?.claim ?? null;
  const amount = earlier ? exactLabel(earlier.amountWei) : faucet && parseWeiString(faucet.amountWei) > 0n ? exactLabel(faucet.amountWei) : null;
  const pending = earlier === null && watch !== "idle";
  const out = !pending && faucet !== null && faucet.enabled && !faucet.available && earlier === null;
  const canClaim = signedIn && faucet !== null && claimOpen(faucet);
  const link = earlier ? explorerTxUrl(network.blockExplorerUrls?.[0] ?? null, earlier.txHash) : null;
  const paid = earlier ? withWalletNote(earlier.amountWei) : null;
  const words = earlier ? (sent ? `Sent ${paid}.` : `This account has already claimed its ${paid}.`) : pending ? (watch === "waiting" ? onItsWay() : STILL_ON_ITS_WAY) : out ? OUT_FOR_TODAY : refusal;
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
            {busy ? `Sending your ${unitName()}…` : `Claim ${amount}`}
          </button>
        ) : null}
        {link ? (
          <a className={styles.link} href={link} target="_blank" rel="noopener noreferrer">
            See the transaction
          </a>
        ) : null}
        {faucet !== null && (!faucet.enabled || out || (!pending && stuck)) ? (
          <a className="btn btn-secondary" href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
            Get test TEL at the Adiri faucet
          </a>
        ) : null}
      </div>
    </>
  );
}
