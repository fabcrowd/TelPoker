"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { exactLabel } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { needsRenewal, type SessionKeyDecision } from "../../lib/table/sessionKey";
import { claimOnItsWay, claimOpen } from "../../lib/onboarding/useFaucet";
import { TableClaim, type TableClaimState } from "./TableClaim";
import styles from "./Table.module.css";

export interface SessionKeyPromptProps {
  decision: SessionKeyDecision;
  /** Sends the renewal transaction; runs only when the player presses the button. */
  onRenew: () => void;
  onOpenCashier: () => void;
  onDismiss: () => void;
  claim?: TableClaimState | null;
  /** What the player lacks for this table's smallest buy-in, counting wallet and lobby; 0n when it is within reach or not known. */
  missing?: bigint;
  /** The wallet holds nothing, so it cannot pay the network fee of a renewal. */
  walletEmpty?: boolean;
  /** Out of sight while the cashier, which offers the same steps, is open beside it. */
  hidden?: boolean;
}

/** Opens by itself when the session key is not usable. It never sends anything on its own. */
export function SessionKeyPrompt({ decision, onRenew, onOpenCashier, onDismiss, claim = null, missing = 0n, walletEmpty = false, hidden = false }: SessionKeyPromptProps) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!hidden) dialog.current?.focus();
  }, [hidden]);
  if (decision === "ready") return null;
  const renewing = needsRenewal(decision);
  const short = missing > 0n;
  // With too little to add, the cashier is no help yet: the claim comes first, or what is missing is said.
  const claimComesFirst = short && claim !== null && (claimOpen(claim) || claimOnItsWay(claim));
  return (
    <div
      ref={dialog}
      tabIndex={-1}
      className={`tp-panel-raised ${styles.prompt} ${styles.keyPrompt}`}
      style={hidden ? { display: "none" } : undefined}
      role="dialog"
      aria-label="Session key"
      onKeyDown={(e) => {
        if (e.key === "Escape") onDismiss();
      }}
      data-testid="session-key-prompt"
      data-decision={decision}
    >
      {renewing ? (
        <>
          {claim !== null && walletEmpty ? (
            <>
              <TableClaim claim={claim} short testId="prompt-claim" />
              {/* Once the claim is sent the balance shown may still be the old one. */}
              {claim.sent ? null : <p data-testid="prompt-renew-fee">Renewing costs a small network fee, and your wallet is empty. Get test TEL first.</p>}
            </>
          ) : null}
          <p>
            Your session key signs your table actions without a wallet pop-up. It needs renewing before you can sit or act. Renewing is one wallet transaction that you
            confirm.
          </p>
          <button type="button" className="tp-btn primary" onClick={onRenew} data-testid="prompt-renew-key">
            Renew session key
          </button>
        </>
      ) : (
        <>
          {claim !== null ? <TableClaim claim={claim} short={short} testId="prompt-claim" /> : null}
          {claimComesFirst ? null : short ? (
            <p data-testid="prompt-missing">
              You need {exactLabel(missing)} more for this table. <Link href="/">See the other tables</Link>
            </p>
          ) : (
            <>
              <p>To take a seat, first move {unitName()} from your wallet to your lobby balance. Press Add {unitName()}, then confirm in your wallet.</p>
              <button type="button" className="tp-btn primary" onClick={onOpenCashier} data-testid="prompt-open-cashier">
                Add {unitName()}
              </button>
            </>
          )}
        </>
      )}
      <button type="button" className="tp-btn quiet small" onClick={onDismiss}>
        Not now
      </button>
    </div>
  );
}
