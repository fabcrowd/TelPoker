// The state of one claim, held once per page so every claim button on it acts as the same button.
import type { FaucetClaimView } from "@telcoinpoker/shared";
import { useCallback, useState } from "react";
import { ApiError } from "../api";
import { refusalText, sendClaim } from "./claim";
import { useClaimWatch, type ClaimWatch } from "./useClaimWatch";

export interface Claiming {
  busy: boolean;
  /** Why the last claim was refused, or null. */
  refusal: string | null;
  /** The claim was sent from this page, not on an earlier visit. */
  sent: boolean;
  watch: ClaimWatch;
  claim: () => Promise<void>;
}

export function useClaim(claimed: (claim: FaucetClaimView) => void, reloadFaucet: () => void): Claiming {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const arrived = useCallback(
    (found: FaucetClaimView): void => {
      claimed(found);
      setSent(true);
    },
    [claimed],
  );
  const { watch, start } = useClaimWatch(arrived);

  async function claim(): Promise<void> {
    setBusy(true);
    setRefusal(null);
    try {
      arrived(await sendClaim());
    } catch (error) {
      // Sent but not confirmed: not a refusal, and the faucet's state is read by the watch.
      if (error instanceof ApiError && error.code === "FAUCET_PENDING") start();
      else {
        setRefusal(refusalText(error));
        reloadFaucet();
      }
    } finally {
      setBusy(false);
    }
  }

  return { busy, refusal, sent, watch, claim };
}
