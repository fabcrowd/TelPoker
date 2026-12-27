"use client";

import { ADIRI_FAUCET_URL, parseWeiString, type TelcoinNetwork } from "@telcoinpoker/shared";
import { CLAIM_FAILED, NETWORK_OUT_FOR_TODAY, onItsWay, OUT_FOR_TODAY, STILL_ON_ITS_WAY } from "../../lib/onboarding/claim";
import { signedKeyWords } from "../../lib/onboarding/directClaim";
import { claimOpen, type Faucet } from "../../lib/onboarding/useFaucet";
import { exactLabel, walletNote, withWalletNote } from "../../lib/table/amounts";
import { explorerTxUrl } from "../../lib/table/tx";
import { showsChips, unitName } from "../../lib/unit";
import { WAITING_LABEL, WALLET_SILENT_TEXT } from "../../lib/walletWait";
import styles from "./GetStarted.module.css";

export interface ClaimTelProps extends Faucet {
  signedIn: boolean;
  network: TelcoinNetwork;
  /** The player has too little to play and has nothing left to claim here. */
  stuck: boolean;
}

/** The claim button, what became of it, and the public faucet wherever this server has nothing to send: a button where it offers no claim, else a link in a sentence. */
export function ClaimTel({ faucet, busy, watch, sent, refusal, claim, signedIn, network, stuck, held, intoLobby, asking, silent }: ClaimTelProps) {
  const earlier = faucet?.claim ?? null;
  const amount = earlier ? exactLabel(earlier.amountWei) : faucet && parseWeiString(faucet.amountWei) > 0n ? exactLabel(faucet.amountWei) : null;
  const failed = earlier === null && faucet?.failed === true;
  const pending = earlier === null && watch !== "idle";
  const out = !failed && !pending && faucet !== null && faucet.enabled && !faucet.available && earlier === null;
  const canClaim = signedIn && faucet !== null && claimOpen({ faucet, watch, held });
  const oneSignature = canClaim && faucet.direct !== undefined;
  const link = earlier ? explorerTxUrl(network.blockExplorerUrls?.[0] ?? null, earlier.txHash) : null;
  const paid = earlier ? withWalletNote(earlier.amountWei) : null;
  const words = earlier && intoLobby ? `Your ${unitName()} ${showsChips() ? "are" : "is"} in your lobby balance.` : earlier ? (sent ?`Sent ${paid}.` : `This account has already claimed its ${paid}.`) : failed ? CLAIM_FAILED : pending ? (watch === "waiting" ? onItsWay() : STILL_ON_ITS_WAY) : out ? (faucet.networkLimited ? NETWORK_OUT_FOR_TODAY : OUT_FOR_TODAY) : refusal;
  return (
    <>
      {/* Always in the page, so a screen reader hears what changes in it. */}
      <p role="status" aria-live="polite" className={styles.claimStatus}>
        {words}
      </p>
      {/* What the wallet will hold: only true of the claim that is sent to it. */}
      {canClaim && !oneSignature && walletNote(faucet.amountWei) !== null ? <p>{withWalletNote(faucet.amountWei)}</p> : null}
      <div className={styles.actions}>
        {canClaim ? (
          <button type="button" className="btn" onClick={() => void claim()} disabled={busy}>
            {asking ? WAITING_LABEL : busy ? `Sending your ${unitName()}…` : oneSignature ? `Get free ${unitName()}` : `Claim ${amount}`}
          </button>
        ) : null}
        {link ? (
          <a className={styles.link} href={link} target="_blank" rel="noopener noreferrer">
            See the transaction
          </a>
        ) : null}
        {faucet !== null && !faucet.enabled ? (
          <a className="btn btn-secondary" href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
            Get test TEL at the Adiri faucet
          </a>
        ) : null}
      </div>
      {oneSignature ? <p>{`Sign one message in your wallet. No fee. ${signedKeyWords(faucet.direct!.maxExpirySeconds)}`}</p> : null}
      {silent ? <p role="status">{WALLET_SILENT_TEXT}</p> : null}
      {faucet !== null && faucet.enabled && (out || failed || refusal !== null || (!pending && stuck)) ? (
        <p>
          <a href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
            Telcoin&apos;s public Adiri faucet
          </a>
          , a separate site, also sends test TEL.
        </p>
      ) : null}
    </>
  );
}
