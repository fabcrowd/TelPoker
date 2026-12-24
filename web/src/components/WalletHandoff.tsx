import { METAMASK_DOWNLOAD } from "../lib/signIn";
import type { WalletHandoffState } from "../lib/useWalletHandoff";
import { NO_WALLET_MESSAGE } from "../lib/wallet";

/** Built from spans, because the table page puts it inside a line of text. */
export function WalletHandoff({ handoff }: { handoff: WalletHandoffState | null }) {
  if (handoff === null) return null;
  const openApp = handoff.action === "open-app";
  return (
    <span className="stack" role="status" data-testid="wallet-handoff">
      <span>{openApp ? "Opening MetaMask…" : `${NO_WALLET_MESSAGE}, then reload this page.`}</span>
      <span className="row">
        {openApp ? (
          <>
            <a className="btn" href={handoff.link}>
              Nothing happened? Open MetaMask
            </a>
            <a className="btn btn-secondary" href={METAMASK_DOWNLOAD} target="_blank" rel="noopener noreferrer">
              Get MetaMask
            </a>
          </>
        ) : (
          <>
            {/* The new tab may have been blocked, so the address is also here to press. */}
            <a className="btn btn-secondary" href={METAMASK_DOWNLOAD} target="_blank" rel="noopener noreferrer">
              Open the MetaMask download page
            </a>
            {handoff.link === null ? null : (
              <a className="btn btn-secondary" href={handoff.link}>
                Open this site in MetaMask
              </a>
            )}
          </>
        )}
      </span>
    </span>
  );
}
