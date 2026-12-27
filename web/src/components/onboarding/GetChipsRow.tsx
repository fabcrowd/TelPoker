"use client";

import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import Link from "next/link";
import { unitName } from "../../lib/unit";
import { ClaimTel } from "./ClaimTel";
import { GetStarted, type GetStartedProps } from "./GetStarted";
import styles from "./GetStarted.module.css";
import { useSharedOnboarding } from "./OnboardingScope";

/**
 * What the lobby puts before its list: the steps for a visitor; for a signed-in player one row with the claim while they have
 * nothing yet and after a claim made in this visit, one line once a claimed player is short of every table, else nothing.
 */
export type StepsPlace = "card" | "row" | "short" | "none";

/** `closed`: the player closed the row of this visit's claim, so the place follows the balance again. */
export function useStepsPlace(signedIn: boolean, closed = false): StepsPlace {
  const shared = useSharedOnboarding();
  if (!signedIn) return "card";
  if (shared === null) return "none";
  const { seatedAt, seatHeld, balances, faucet, states, claiming } = shared.onboarding;
  // What the player pressed for stays in sight, with what became of it, until they leave the page.
  if (!closed && (claiming.sent || claiming.busy || claiming.watch !== "idle")) return "row";
  // Until the balances and the claim are known nothing is shown, so a player with chips never sees the row flash by. A seat that is
  // only held for the player still needs chips.
  if ((seatedAt !== null && !seatHeld) || balances === null || faucet === null) return "none";
  if (faucet.claim !== null) return states.tel === "attention" ? "short" : "none";
  return balances.lobby > 0n || states.tel === "done" ? "none" : "row";
}

export function GetStartedPlace({ closed, onClose, ...props }: Omit<GetStartedProps, "signInHere"> & { closed: boolean; onClose: () => void }) {
  const shared = useSharedOnboarding();
  const place = useStepsPlace(props.me !== null, closed);
  if (place === "card") return <GetStarted {...props} signInHere />;
  if (place === "none" || shared === null) return null;
  if (place === "short") {
    return (
      <p id="get-started" className={styles.box} data-testid="chips-short">
        This account has had its free {unitName()} and has too few for a table.{" "}
        <a href={ADIRI_FAUCET_URL} target="_blank" rel="noopener noreferrer">
          Telcoin&apos;s public Adiri faucet
        </a>
        , a separate site, also sends test TEL.
      </p>
    );
  }
  const { claiming, states } = shared.onboarding;
  return (
    <section id="get-started" className={styles.box} aria-label="Free chips" data-testid="get-chips-row">
      <ClaimTel {...claiming} stuck={states.tel === "attention"} signedIn network={shared.network} />
      {claiming.sent && !claiming.busy ? (
        <div className={styles.actions}>
          {states.tel === "done" ? (
            <Link href={props.pickHref} className={styles.link}>
              Pick a table
            </Link>
          ) : null}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Close
          </button>
        </div>
      ) : null}
    </section>
  );
}
