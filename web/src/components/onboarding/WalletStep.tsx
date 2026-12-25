import { metaMaskDeepLink } from "@telcoinpoker/shared";
import Link from "next/link";
import type { StepState, WalletFact } from "../../lib/onboarding/steps";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

const METAMASK_DOWNLOAD = "https://metamask.io/download/";

export function WalletStep({ state, wallet, open }: { state: StepState; wallet: WalletFact; open: boolean }) {
  return (
    <Step id="wallet" state={state} title="Wallet" open={open}>
      {wallet.kind === "checking" ? <p>Looking for a wallet…</p> : null}
      {wallet.kind === "found" ? <p>{wallet.name === null ? "A wallet was found." : `${wallet.name} found.`}</p> : null}
      {wallet.kind === "none" ? (
        <>
          {/* The browser proof in adiri/ waits for "none was found". */}
          <p>You need a wallet, and none was found. Install one, then reload this page.</p>
          <div className={styles.actions}>
            <a className="btn btn-secondary" href={METAMASK_DOWNLOAD} target="_blank" rel="noopener noreferrer">
              Install MetaMask
            </a>
            {/* "none" is only known in the browser, so the page address is there to read. */}
            <a className={`btn btn-secondary ${styles.phoneOnly}`} href={metaMaskDeepLink(window.location.href)}>
              Open this page in MetaMask
            </a>
          </div>
          <p>
            <Link className={styles.link} href="/practice">
              Try a practice hand first.
            </Link>
          </p>
        </>
      ) : null}
    </Step>
  );
}
