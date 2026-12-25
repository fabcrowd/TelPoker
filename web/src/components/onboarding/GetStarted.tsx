"use client";

import type { LobbyTableView, MyAccount, TelcoinNetwork } from "@telcoinpoker/shared";
import { allDone } from "../../lib/onboarding/steps";
import { useOnboarding, type Onboarding } from "../../lib/onboarding/useOnboarding";
import styles from "./GetStarted.module.css";
import { NetworkStep } from "./NetworkStep";
import { onboardingNetwork, useSharedOnboarding } from "./OnboardingScope";
import { PlayStep } from "./PlayStep";
import { SignInStep } from "./SignInStep";
import { TelStep } from "./TelStep";
import { WalletStep } from "./WalletStep";

export interface GetStartedProps {
  /** The tables' chain, or null while it is not known. */
  chainId: number | null;
  me: MyAccount | null;
  tables: readonly LobbyTableView[];
  /** Where "Pick a table" leads. */
  pickHref: string;
  signInHere: boolean;
}

/** The way from no wallet to a seat. Its TEL is test TEL, so it is not shown for another chain. */
export function GetStarted(props: GetStartedProps) {
  const shared = useSharedOnboarding();
  const network = onboardingNetwork(props.chainId);
  if (network === null) return null;
  return shared === null ? <OwnReading {...props} network={network} /> : <Steps {...props} {...shared} />;
}

/** For a page without an OnboardingScope. */
function OwnReading(props: GetStartedProps & { network: TelcoinNetwork }) {
  return <Steps {...props} onboarding={useOnboarding(props.network, props.me, props.tables)} />;
}

function Steps({ chainId, me, pickHref, signInHere, network, onboarding }: GetStartedProps & { network: TelcoinNetwork; onboarding: Onboarding }) {
  const { states, wallet, seatedAt, seatHeld, settled } = onboarding;
  // A seated player has most likely finished, and must not see the steps flash by while the facts come in. Anyone else sees them at once.
  if (allDone(states) || (seatedAt !== null && !settled)) return null;
  // Signing in took a wallet, so for a signed-in player its two steps show only when one of them needs something.
  const showWallet = me === null || (settled && states.wallet !== "done");
  const showNetwork = me === null || (settled && states.network !== "done");
  const shown = [showWallet ? "wallet" : null, showNetwork ? "network" : null, "signIn", "tel", "play"] as const;
  const open = shown.find((id) => id !== null && states[id] !== "done");
  return (
    <section id="get-started" className={styles.box} aria-labelledby="get-started-title" data-testid="get-started">
      <h2 id="get-started-title" className={styles.title}>
        New here? Get to a seat
      </h2>
      <ol className={styles.steps}>
        {showWallet ? <WalletStep state={states.wallet} wallet={wallet} open={open === "wallet"} /> : null}
        {showNetwork ? <NetworkStep onboarding={onboarding} chainName={network.chainName} open={open === "network"} /> : null}
        <SignInStep state={states.signIn} wallet={wallet} me={me} chainId={chainId} signInHere={signInHere} open={open === "signIn"} />
        <TelStep onboarding={onboarding} signedIn={me !== null} network={network} open={open === "tel"} />
        <PlayStep state={states.play} seatedAt={seatedAt} seatHeld={seatHeld} pickHref={pickHref} ready={states.signIn === "done" && states.tel === "done"} open={open === "play"} />
      </ol>
    </section>
  );
}
