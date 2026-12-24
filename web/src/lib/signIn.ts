// What a sign-in button does, and the mark in the address that carries a sign-in from a phone browser into MetaMask's own browser.

export const METAMASK_DOWNLOAD = "https://metamask.io/download/";
/** The mark is this name and value and nothing else: never put a token, a signature or an address in a link. */
export const SIGN_IN_PARAM = "signin";
export const SIGN_IN_VALUE = "metamask";

/** "prompt": ask the wallet in the page. "open-app": go to MetaMask's browser. "install": offer the MetaMask download. */
export type SignInAction = "prompt" | "open-app" | "install";

export function signInAction(hasWallet: boolean, handheld: boolean): SignInAction {
  if (hasWallet) return "prompt";
  return handheld ? "open-app" : "install";
}

export interface BrowserFacts {
  userAgent: string;
  maxTouchPoints?: number;
  userAgentData?: { mobile?: boolean };
}

/** A phone or tablet, from what the browser says about itself. The screen's width plays no part. */
export function isHandheld({ userAgent, maxTouchPoints = 0, userAgentData }: BrowserFacts): boolean {
  if (userAgentData?.mobile === true || /Android|iPhone|iPad|iPod|Mobile/.test(userAgent)) return true;
  // iPadOS reports itself as a Mac; no Mac has a touch screen.
  return /Macintosh/.test(userAgent) && maxTouchPoints > 1;
}

export function withSignInMarker(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.set(SIGN_IN_PARAM, SIGN_IN_VALUE);
  return url.toString();
}

export function withoutSignInMarker(pageUrl: string): string {
  const url = new URL(pageUrl);
  url.searchParams.delete(SIGN_IN_PARAM);
  return url.toString();
}

export function hasSignInMarker(): boolean {
  return new URL(window.location.href).searchParams.get(SIGN_IN_PARAM) === SIGN_IN_VALUE;
}

let claims = 0;

/** Held by a sign-in button that will use the mark itself. Returns the release. */
export function claimSignInMarker(): () => void {
  claims += 1;
  return () => void (claims -= 1);
}

export function signInMarkerClaimed(): boolean {
  return claims > 0;
}

/** Removes the mark from the address without a reload. True for the one caller that found it there. */
export function takeSignInMarker(): boolean {
  if (!hasSignInMarker()) return false;
  window.history.replaceState(null, "", withoutSignInMarker(window.location.href));
  return true;
}
