"use client";

import type { TelcoinNetwork } from "@telcoinpoker/shared";
import { claimOpen, type Faucet } from "../../lib/onboarding/useFaucet";
import { unitName } from "../../lib/unit";
import { ClaimTel } from "../onboarding/ClaimTel";
import styles from "./Table.module.css";

/** What the table page knows about the free claim; null where there is none (another chain than Adiri, or no sign-in). */
export interface TableClaimState extends Faucet {
  network: TelcoinNetwork;
}

export interface TableClaimProps {
  claim: TableClaimState;
  /** The player cannot reach this table's smallest buy-in with what they have. */
  short: boolean;
  testId: string;
}

/** The free chips, at the table itself. Once pressed it stays, to say what became of the claim. */
export function TableClaim({ claim: { network, ...faucet }, short, testId }: TableClaimProps) {
  const open = claimOpen(faucet);
  const started = faucet.busy || faucet.sent || faucet.watch !== "idle" || faucet.refusal !== null;
  if (faucet.faucet === null || (!open && !started && !short)) return null;
  return (
    <div className={styles.claim} data-testid={testId}>
      {open ? (
        <p>
          <strong>{short ? "Start here: get" : "Get"} your free {unitName()}.</strong> They have no value and are only for play.
        </p>
      ) : null}
      <ClaimTel {...faucet} network={network} signedIn stuck={short && !open} />
    </div>
  );
}
