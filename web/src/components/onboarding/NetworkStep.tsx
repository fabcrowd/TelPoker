import type { Onboarding } from "../../lib/onboarding/useOnboarding";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

export function NetworkStep({ onboarding, chainName }: { onboarding: Onboarding; chainName: string }) {
  const { states, wallet, network, networkError, addNetwork } = onboarding;
  return (
    <Step id="network" state={states.network} title="Network">
      {wallet.kind !== "found" ? (
        <p>Needs a wallet first.</p>
      ) : network === "on" ? (
        <p>Your wallet is on {chainName}.</p>
      ) : (
        <>
          <p role={networkError === null ? undefined : "alert"}>{networkError ?? `Your wallet still needs ${chainName}.`}</p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-secondary" onClick={() => void addNetwork()}>
              Add Adiri to my wallet
            </button>
          </div>
        </>
      )}
    </Step>
  );
}
