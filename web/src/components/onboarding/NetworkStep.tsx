import type { Onboarding } from "../../lib/onboarding/useOnboarding";
import { WALLET_SILENT_TEXT } from "../../lib/walletWait";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

export function NetworkStep({ onboarding, chainName, open }: { onboarding: Onboarding; chainName: string; open: boolean }) {
  const { states, wallet, network, networkError, addNetwork, networkWaiting, networkSilent } = onboarding;
  return (
    <Step id="network" state={states.network} title="Network" open={open}>
      {wallet.kind !== "found" ? (
        <p>Needs a wallet first.</p>
      ) : network === "on" ? (
        <p>Your wallet is on {chainName}.</p>
      ) : (
        <>
          <p role={networkError === null ? undefined : "alert"}>{networkError ?? `Your wallet still needs ${chainName}.`}</p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" onClick={() => void addNetwork()} disabled={networkWaiting}>
              {networkWaiting ? "Waiting for your wallet…" : "Add Adiri to my wallet"}
            </button>
          </div>
          {networkSilent ? <p role="status">{WALLET_SILENT_TEXT}</p> : null}
        </>
      )}
    </Step>
  );
}
