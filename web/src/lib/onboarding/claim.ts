// The test-TEL claim: the two calls, and what a refusal means in plain words.
import type { FaucetClaimView, FaucetView } from "@telcoinpoker/shared";
import { ApiError, apiRequest } from "../api";
import { showsChips, unitName } from "../unit";

export const FAUCET_OFF_VIEW: FaucetView = { enabled: false, amountWei: "0", available: false, claim: null };
export const OUT_FOR_TODAY = "The claim is out of test TEL for today.";
export const STILL_ON_ITS_WAY = "Still on its way. Reload this page in a few minutes.";
export const onItsWay = (): string => `Your ${unitName()} ${showsChips() ? "are on their" : "is on its"} way. This can take a minute.`;

/** A server without the route, or one that cannot answer, offers no claim: the public faucet link is still there. */
export async function loadFaucet(): Promise<FaucetView> {
  try {
    return (await apiRequest<FaucetView>("/api/faucet")).data;
  } catch (error) {
    if (error instanceof ApiError) return FAUCET_OFF_VIEW;
    throw error;
  }
}

export const sendClaim = async (): Promise<FaucetClaimView> => (await apiRequest<FaucetClaimView>("/api/faucet/claim", { method: "POST" })).data;

/** Null when the refusal is shown by the faucet's own state (off, or already claimed) and needs no line of its own. */
export function refusalText(error: unknown): string | null {
  if (!(error instanceof ApiError)) return "The claim failed. Please try again.";
  switch (error.code) {
    case "FAUCET_OFF":
    case "FAUCET_CLAIMED":
      return null;
    case "FAUCET_UNAVAILABLE":
      return OUT_FOR_TODAY;
    case "RATE_LIMITED":
      return "Too many tries. Wait a little and try again.";
    case "UNAUTHENTICATED":
      return "Your sign-in ended. Sign in again, then claim.";
    default:
      return error.message;
  }
}
