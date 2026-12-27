import { metaMaskDeepLink } from "@telcoinpoker/shared";
import { isHandheld, METAMASK_DOWNLOAD, signInAction, withSignInMarker } from "../../lib/signIn";
import { unitName } from "../../lib/unit";

/**
 * For a browser with no wallet and no way to one, where a wallet is needed: it says so, and offers the way that works there. A phone
 * or tablet opens this page inside MetaMask; a computer installs it.
 */
export function NoWalletStep({ className, children }: { className?: string; children?: string }) {
  const inApp = signInAction(false, isHandheld(navigator)) === "open-app";
  return (
    <span className={className} data-testid="no-wallet">
      {children ?? `No wallet was found in this browser, so ${unitName()} cannot be added or withdrawn here.`}
      <a className="tp-btn primary" href={inApp ? metaMaskDeepLink(withSignInMarker(window.location.href)) : METAMASK_DOWNLOAD} data-testid="no-wallet-link">
        {inApp ? "Open in MetaMask" : "Get MetaMask"}
      </a>
    </span>
  );
}
