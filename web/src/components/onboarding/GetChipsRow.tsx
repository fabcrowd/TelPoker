"use client";

import { ClaimTel } from "./ClaimTel";
import { GetStarted, type GetStartedProps } from "./GetStarted";
import styles from "./GetStarted.module.css";
import { useSharedOnboarding } from "./OnboardingScope";

/** What the lobby puts before its list: the steps for a visitor, one row with the claim for a signed-in player with nothing yet, else nothing. */
export type StepsPlace = "card" | "row" | "none";

export function useStepsPlace(signedIn: boolean): StepsPlace {
  const shared = useSharedOnboarding();
  if (!signedIn) return "card";
  if (shared === null) return "none";
  const { seatedAt, seatHeld, balances, faucet, states } = shared.onboarding;
  // Until the balances and the claim are known nothing is shown, so a player with chips never sees the row flash by. A seat that is
  // only held for the player still needs chips.
  if ((seatedAt !== null && !seatHeld) || balances === null || faucet === null) return "none";
  return balances.lobby > 0n || states.tel === "done" || faucet.claim !== null ? "none" : "row";
}

export function GetStartedPlace(props: Omit<GetStartedProps, "signInHere">) {
  const shared = useSharedOnboarding();
  const place = useStepsPlace(props.me !== null);
  if (place === "card") return <GetStarted {...props} signInHere />;
  if (place === "none" || shared === null) return null;
  return (
    <section id="get-started" className={styles.box} aria-label="Free chips" data-testid="get-chips-row">
      <ClaimTel {...shared.onboarding.claiming} stuck={shared.onboarding.states.tel === "attention"} signedIn network={shared.network} />
    </section>
  );
}
