"use client";

import { ADIRI_PRESET_ENV, type LobbyTableView, type MyAccount, type TelcoinNetwork } from "@telcoinpoker/shared";
import { allDone } from "../../lib/onboarding/steps";
import { useOnboarding } from "../../lib/onboarding/useOnboarding";
import { networkForChain } from "../../lib/table/readClient";
import styles from "./GetStarted.module.css";
import { NetworkStep } from "./NetworkStep";
import { PlayStep } from "./PlayStep";
import { SignInStep } from "./SignInStep";
import { TelStep } from "./TelStep";
import { WalletStep } from "./WalletStep";

const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);

export interface GetStartedProps {
  /** The tables' chain, or null while it is not known. */
  chainId: number | null;
  me: MyAccount | null;
  tables: readonly LobbyTableView[];
  /** Where "Pick a table" leads. */
  pickHref: string;
  signInHere: boolean;
  /** Called when a claim is confirmed, for whatever else on the page shows a balance. */
  onClaimed?: () => void;
}

/** The way from no wallet to a seat. Its TEL is test TEL, so it is not shown for another chain. */
export function GetStarted(props: GetStartedProps) {
  const network = networkForChain(ADIRI_CHAIN_ID);
  if (network === null || (props.chainId !== null && props.chainId !== ADIRI_CHAIN_ID)) return null;
  return <Steps {...props} network={network} />;
}

function Steps({ chainId, me, tables, pickHref, signInHere, network, onClaimed }: GetStartedProps & { network: TelcoinNetwork }) {
  const onboarding = useOnboarding(network, me, tables, onClaimed);
  const { states, wallet, seatedAt, settled } = onboarding;
  // A player who has finished must not see the steps flash by while the facts come in.
  if (allDone(states) || (me !== null && !settled)) return null;
  return (
    <section className={styles.box} aria-labelledby="get-started-title" data-testid="get-started">
      <h2 id="get-started-title" className={styles.title}>
        New here? Get to a seat
      </h2>
      <ol className={styles.steps}>
        <WalletStep state={states.wallet} wallet={wallet} />
        <NetworkStep onboarding={onboarding} chainName={network.chainName} />
        <SignInStep state={states.signIn} wallet={wallet} me={me} chainId={chainId} signInHere={signInHere} />
        <TelStep onboarding={onboarding} signedIn={me !== null} network={network} />
        <PlayStep state={states.play} seatedAt={seatedAt} pickHref={pickHref} />
      </ol>
    </section>
  );
}
