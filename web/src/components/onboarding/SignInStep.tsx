import type { MyAccount } from "@telcoinpoker/shared";
import type { StepState, WalletFact } from "../../lib/onboarding/steps";
import { shortAddress } from "../../lib/table/amounts";
import { useConnectsHere } from "../../lib/useWalletHandoff";
import { LoginButton } from "../LoginButton";
import styles from "./GetStarted.module.css";
import { Step } from "./Step";

export interface SignInStepProps {
  state: StepState;
  wallet: WalletFact;
  me: MyAccount | null;
  chainId: number | null;
  /** False on the sign-in page, which has its own button above the steps. */
  signInHere: boolean;
  open: boolean;
}

export function SignInStep({ state, wallet, me, chainId, signInHere, open }: SignInStepProps) {
  const connectsHere = useConnectsHere(chainId);
  // Signing in also adds the network, so its button shows while the network step is the open one. A phone without a wallet that can
  // connect from this browser has it too.
  const button =
    me === null && signInHere && (wallet.kind === "found" || (wallet.kind === "none" && connectsHere)) ? (
      <div className={styles.actions}>
        <LoginButton chainId={chainId} />
      </div>
    ) : null;
  return (
    <Step id="signIn" state={state} title="Sign in" open={open} always={button}>
      {me ? (
        <p>Signed in as {me.profile?.username ?? shortAddress(me.address)}.</p>
      ) : (
        <p>One signature. No gas and no transaction.{signInHere ? "" : " Use the sign-in button above."}</p>
      )}
    </Step>
  );
}
