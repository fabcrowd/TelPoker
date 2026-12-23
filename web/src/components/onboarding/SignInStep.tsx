import type { MyAccount } from "@telcoinpoker/shared";
import type { StepState, WalletFact } from "../../lib/onboarding/steps";
import { shortAddress } from "../../lib/table/amounts";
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
}

export function SignInStep({ state, wallet, me, chainId, signInHere }: SignInStepProps) {
  return (
    <Step id="signIn" state={state} title="Sign in">
      {me ? (
        <p>Signed in as {me.profile?.username ?? shortAddress(me.address)}.</p>
      ) : (
        <>
          <p>One signature. No gas and no transaction.{signInHere ? "" : " Use the sign-in button above."}</p>
          {signInHere && wallet.kind === "found" ? (
            <div className={styles.actions}>
              <LoginButton chainId={chainId} />
            </div>
          ) : null}
        </>
      )}
    </Step>
  );
}
