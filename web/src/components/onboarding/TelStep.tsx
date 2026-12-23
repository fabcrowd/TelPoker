import type { TelcoinNetwork } from "@telcoinpoker/shared";
import type { Onboarding } from "../../lib/onboarding/useOnboarding";
import { amountLabel, rateText } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { ClaimTel } from "./ClaimTel";
import { Step } from "./Step";

function balanceLine({ seatedAt, balances, balancesPending }: Onboarding, signedIn: boolean): string {
  if (seatedAt !== null) return "You are seated.";
  if (!signedIn) return `Sign in first, then get your free ${unitName()} here.`;
  if (balancesPending) return "Checking your balance…";
  if (balances === null) return "Your wallet balance cannot be read right now.";
  if (balances.lobby > 0n) return `You have ${unitName()} in your lobby balance.`;
  return `Your wallet holds ${amountLabel(balances.wallet)}.`;
}

export function TelStep({ onboarding, signedIn, network }: { onboarding: Onboarding; signedIn: boolean; network: TelcoinNetwork }) {
  const rate = rateText();
  return (
    <Step id="tel" state={onboarding.states.tel} title={`Get free ${unitName()}`}>
      <p>{balanceLine(onboarding, signedIn)}</p>
      {onboarding.states.tel === "attention" ? <p>That is less than the smallest buy-in here needs.</p> : null}
      <p>Test TEL has no value and is only for play.</p>
      {rate ? <p>{rate}</p> : null}
      <ClaimTel faucet={onboarding.faucet} claimed={onboarding.claimed} reloadFaucet={onboarding.reloadFaucet} stuck={onboarding.states.tel === "attention"} signedIn={signedIn} network={network} />
    </Step>
  );
}
