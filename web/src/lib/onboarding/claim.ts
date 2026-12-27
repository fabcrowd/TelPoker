// The test-TEL claim: the two calls, and what a refusal means in plain words.
import { parseWeiString, type FaucetClaimView, type FaucetDirectView, type FaucetView } from "@telcoinpoker/shared";
import { ApiError, apiRequest } from "../api";
import { showsChips, unitName } from "../unit";

export const FAUCET_OFF_VIEW: FaucetView = { enabled: false, amountWei: "0", available: false, claim: null };
export const OUT_FOR_TODAY = "The claim is out of test TEL for today.";
export const NETWORK_OUT_FOR_TODAY = "Too many claims from your network today. You can claim again after 00:00 UTC.";
/** The server's words for the refused press, said here without one. */
export const CLAIM_FAILED = "The transfer of test TEL to this wallet failed and will not be tried again.";
export const STILL_ON_ITS_WAY = "Still on its way. This page keeps checking.";
export const onItsWay = (): string => `Your ${unitName()} ${showsChips() ? "are on their" : "is on its"} way. This can take a minute.`;

/** The answer, or "no claim" for anything else: the table page shows this beside a player's ways out, so a bad answer must never break it. */
function readView(data: unknown): FaucetView {
  const view = data as FaucetView;
  try {
    parseWeiString(view.amountWei);
    if (view.claim !== null) parseWeiString(view.claim.amountWei);
    return typeof view.enabled === "boolean" && typeof view.available === "boolean" ? view : FAUCET_OFF_VIEW;
  } catch {
    return FAUCET_OFF_VIEW;
  }
}

/** A server without the route, or one that cannot answer, offers no claim: the public faucet link is still there. */
export async function loadFaucet(): Promise<FaucetDirectView> {
  try {
    return readView((await apiRequest<FaucetDirectView>("/api/faucet")).data);
  } catch {
    return FAUCET_OFF_VIEW;
  }
}

/** Throws for an answer without an amount, which no page could show: the faucet's state then says what became of the claim. */
export async function sendClaim(): Promise<FaucetClaimView> {
  const { data } = await apiRequest<FaucetClaimView>("/api/faucet/claim", { method: "POST" });
  parseWeiString(data.amountWei);
  return data;
}

/**
 * Null when the refusal is shown by the faucet's own state (off) and needs no line of its own. FAUCET_CLAIMED keeps the server's words:
 * the page shows the earlier transfer instead when there is one, and when there is none the claim failed and is not tried again.
 * RATE_LIMITED keeps them too: only the server knows whether the wait is a moment (too many requests) or until tomorrow (the day's
 * claims of this network are used up).
 */
export function refusalText(error: unknown): string | null {
  if (!(error instanceof ApiError)) return "The claim failed. Please try again.";
  switch (error.code) {
    case "FAUCET_OFF":
      return null;
    case "FAUCET_UNAVAILABLE":
      return OUT_FOR_TODAY;
    case "UNAUTHENTICATED":
      return "Your sign-in ended. Sign in again, then claim.";
    default:
      return error.message;
  }
}
