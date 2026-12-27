import { metaMaskDeepLink } from "@telcoinpoker/shared";
import Link from "next/link";
import type { StepState, WalletFact } from "../../lib/onboarding/steps";
import { useConnectsHere } from "../../lib/useWalletHandoff";
import { LoginButton } from "../LoginButton";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

const METAMASK_DOWNLOAD = "https://metamask.io/download/";

interface WalletStepProps {
  state: StepState;
  wallet: WalletFact;
  chainId: number | null;
  /** False on the sign-in page, which has its own button above the steps. */
  signInHere: boolean;
  open: boolean;
}

export function WalletStep({ state, wallet, chainId, signInHere, open }: WalletStepProps) {
  const connectsHere = useConnectsHere(chainId);
  const install = (
    <a className="btn btn-secondary" href={METAMASK_DOWNLOAD} target="_blank" rel="noopener noreferrer">
      Install MetaMask
    </a>
  );
  const practice = (
    <p>
      <Link className={styles.link} href="/practice">
        Try a practice hand first.
      </Link>
    </p>
  );
  return (
    <Step id="wallet" state={state} title="Wallet" open={open}>
      {wallet.kind === "checking" ? <p>Looking for a wallet…</p> : null}
      {wallet.kind === "found" ? <p>{wallet.name === null ? "A wallet was found." : `${wallet.name} found.`}</p> : null}
      {wallet.kind === "none" && connectsHere ? (
        <>
          <p>Sign in with MetaMask from this browser: the app opens, you approve, and you come back.{signInHere ? "" : " Use the sign-in button above."}</p>
          <div className={styles.actions}>
            {signInHere ? <LoginButton chainId={chainId} /> : null}
            {install}
          </div>
          {practice}
        </>
      ) : null}
      {wallet.kind === "none" && !connectsHere ? (
        <>
          {/* The browser proof in adiri/ waits for "none was found". */}
          <p>You need a wallet, and none was found. Install one, then reload this page.</p>
          <div className={styles.actions}>
            {install}
            {/* "none" is only known in the browser, so the page address is there to read. */}
            <a className={`btn btn-secondary ${styles.phoneOnly}`} href={metaMaskDeepLink(window.location.href)}>
              Open this page in MetaMask
            </a>
          </div>
          {practice}
        </>
      ) : null}
    </Step>
  );
}
