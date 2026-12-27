"use client";

import type { LobbyTableView, MyAccount, TelcoinNetwork } from "@telcoinpoker/shared";
import Link from "next/link";
import { networkApplies, progress, stepsShown }from "../../lib/onboarding/steps";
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
  if (!stepsShown(onboarding)) return null;
  // Signing in took a wallet, so for a signed-in player its two steps show only when one of them needs something.
  const showWallet = me === null || (settled && states.wallet !== "done");
  const hasNetwork = networkApplies(wallet, me !== null);
  const showNetwork = hasNetwork && (me === null || (settled && states.network !== "done"));
  const shown = [showWallet ? "wallet" : null, showNetwork ? "network" : null, "signIn", "tel", "play"] as const;
  const path = progress(states, shown, hasNetwork ? null : "network");
  const open = path.find((step) => step.current)?.id;
  const done = path.filter((step) => step.done).length;
  // A signed-in player's two hidden steps count as done, which is only known once the facts are in. Until then no number is
  // stated, so it can never fall as they arrive. A visitor's steps are counted from facts that are known.
  const known = me === null || settled;
  return (
    <div>
      <section id="get-started" className={styles.box} aria-labelledby="get-started-title" data-testid="get-started">
        <div className={styles.header}>
          <h2 id="get-started-title" className={styles.title}>
            New here? Get to a seat
          </h2>
          {/* Hidden, not removed, while unknown: the line keeps its size, so nothing moves. */}
          <p className={styles.count} style={known ? undefined : { visibility: "hidden" }}>{`${known ? done : 0} of ${path.length} done`}</p>
        </div>
        <div className={styles.rail} role="img" aria-label={known ? `${done} of ${path.length} steps done` : "Checking your progress"}>
          {path.map((step) => (
            <span key={step.id} className={styles.segment} data-state={!known ? "unknown" : step.done ? "done" : step.current ? "current" : "todo"} />
          ))}
        </div>
        <ol className={styles.steps}>
          {showWallet ? <WalletStep state={states.wallet} wallet={wallet} chainId={chainId} signInHere={signInHere} open={open === "wallet"} /> : null}
          {showNetwork ? <NetworkStep onboarding={onboarding} chainName={network.chainName} open={open === "network"} /> : null}
          <SignInStep state={states.signIn} wallet={wallet} me={me} chainId={chainId} signInHere={signInHere} open={open === "signIn"} />
          <TelStep onboarding={onboarding} signedIn={me !== null} network={network} open={open === "tel"} />
          <PlayStep state={states.play} seatedAt={seatedAt} seatHeld={seatHeld} pickHref={pickHref} ready={states.signIn === "done" && states.tel === "done"} open={open === "play"} intoLobby={onboarding.claiming.intoLobby} />
        </ol>
      </section>
      {/* Under the box, so its words do not count against the steps' own. */}
      <Link className={`${styles.link} ${styles.learn}`} href="/learn">
        New to poker? How to play
      </Link>
    </div>
  );
}
