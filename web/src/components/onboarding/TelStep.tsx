import type { TelcoinNetwork } from "@telcoinpoker/shared";
import type { Onboarding } from "../../lib/onboarding/useOnboarding";
import { amountLabel, rateText } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { ClaimTel } from "./ClaimTel";
import { Step } from "./Step";

function balanceLine({ seatedAt, seatHeld, balances, balancesPending, faucet }: Onboarding, signedIn: boolean): string {
  if (seatedAt !== null && !seatHeld) return "You are seated.";
  // A server that offers no claim has nothing to promise here.
  if (!signedIn) return faucet?.enabled === false ? "Sign in first to see your balance." : `Sign in first, then claim your free ${unitName()} here.`;
  if (balancesPending) return "Checking your balance…";
  if (balances === null) return "Your wallet balance cannot be read right now.";
  if (balances.lobby > 0n) return `You have ${amountLabel(balances.lobby)} in your lobby balance.`;
  return `Your wallet holds ${amountLabel(balances.wallet)}.`;
}

export function TelStep({ onboarding, signedIn, network, open }: { onboarding: Onboarding; signedIn: boolean; network: TelcoinNetwork; open: boolean }) {
  const rate = rateText();
  const claim = <ClaimTel {...onboarding.claiming} stuck={onboarding.states.tel === "attention"} signedIn={signedIn} network={network} />;
  const balance = (
    <>
      <p>{balanceLine(onboarding, signedIn)}</p>
      {onboarding.states.tel === "attention" ? <p>That is less than the smallest buy-in here needs.</p> : null}
    </>
  );
  return (
    // A signed-in player has a balance and can claim, so the balance, its warning, the claim and its outcome show whichever
    // step is open.
    <Step id="tel" state={onboarding.states.tel} title={`Get free ${unitName()}`} open={open} before={signedIn ? balance : null} always={signedIn ? claim : null}>
      {signedIn ? null : balance}
      <p>Test TEL has no value and is only for play.</p>
      {rate ? <p>{rate}</p> : null}
      {onboarding.faucet?.enabled === true && onboarding.faucet.available && !onboarding.faucet.failed && onboarding.faucet.claim === null && onboarding.claiming.refusal === null ? <p>{onboarding.faucet.direct ? "This site puts them in your lobby balance. You do not need a faucet." : "This site sends them to your wallet. You do not need a faucet."}</p> : null}
      {signedIn ? null : claim}
    </Step>
  );
}
