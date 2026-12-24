import { getInjectedProvider, resolveWallet } from "./wallet";

/** How long a wallet that was not there at first is still waited for. */
export const LATE_WALLET_MS = 3_000;
/** What a wallet that comes after the page says: EIP-6963, and MetaMask's own event for window.ethereum. */
const ARRIVALS = ["eip6963:announceProvider", "ethereum#initialized"];

/** Whether a wallet is in the page at this moment, without waiting: for a tap, which can only be stopped at once. */
export function walletInPage(): boolean {
  let announced = false;
  const onAnnounce = (): void => void (announced = true);
  window.addEventListener("eip6963:announceProvider", onAnnounce);
  // EIP-6963 wallets answer the request while it is being dispatched.
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  window.removeEventListener("eip6963:announceProvider", onAnnounce);
  return announced || getInjectedProvider() !== null;
}

/**
 * Looks for a wallet now, and again whenever one says it has arrived. `onWallet` is called once, for the first wallet found;
 * `onEmpty` after each look that found none; `onExpired` when the time ends without a wallet. Returns how to stop.
 */
export function watchForWallet(onWallet: () => void, { onEmpty, onExpired }: { onEmpty?: () => void; onExpired?: () => void } = {}): () => void {
  let done = false;
  let looking = false;
  let expired = false;
  const unlisten = (): void => {
    clearTimeout(timer);
    for (const name of ARRIVALS) window.removeEventListener(name, look);
  };
  const stop = (): void => {
    done = true;
    unlisten();
  };
  const seen = (found: boolean): void => {
    looking = false;
    if (done) return;
    if (found) {
      stop();
      return onWallet();
    }
    onEmpty?.();
    if (!expired) return;
    stop();
    onExpired?.();
  };
  function look(): void {
    // The search itself asks the wallets to announce, so an announcement during a search must not start another.
    if (done || looking) return;
    looking = true;
    void resolveWallet().then(
      (found) => seen(found.provider !== null),
      () => seen(false),
    );
  }
  const timer = setTimeout(() => {
    expired = true;
    unlisten();
    // A search still running has the last word.
    if (looking) return;
    stop();
    onExpired?.();
  }, LATE_WALLET_MS);
  for (const name of ARRIVALS) window.addEventListener(name, look);
  look();
  return stop;
}
