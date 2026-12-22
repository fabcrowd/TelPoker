import type { DiscoveredWallet } from "@telcoinpoker/shared";
import type { Eip1193Provider } from "../wallet";

export const METAMASK_RDNS = "io.metamask";
/** localStorage key of the wallet the player chose (its EIP-6963 rdns). */
export const WALLET_CHOICE_KEY = "tp-wallet-choice";

/**
 * Which wallet the table page talks to. When several extensions are installed (MetaMask and Uniswap, say), they fight
 * over window.ethereum, so the page must not take whatever won. EIP-6963 lists each wallet by name: MetaMask is
 * the wallet the player chose before (stored by rdns) wins, then MetaMask, then the legacy window.ethereum, then the
 * first announced wallet.
 */
export function chooseProvider(
  wallets: readonly DiscoveredWallet[],
  injected: Eip1193Provider | null,
  storedRdns: string | null = null,
): Eip1193Provider | null {
  const chosen = storedRdns === null ? undefined : wallets.find((w) => w.info.rdns === storedRdns);
  if (chosen) return chosen.provider as unknown as Eip1193Provider;
  const metaMask = wallets.find((w) => w.info.rdns === METAMASK_RDNS);
  if (metaMask) return metaMask.provider as unknown as Eip1193Provider;
  if (injected) return injected;
  const first = wallets[0];
  return first ? (first.provider as unknown as Eip1193Provider) : null;
}

/** The events a wallet emits when the owner changes account or network in the wallet itself. */
export interface EmitsEvents {
  on?(event: string, listener: () => void): void;
  removeListener?(event: string, listener: () => void): void;
}

/** Calls `onChange` at once when the wallet's account or network changes; returns the unsubscribe. A wallet without events is polled instead. */
export function watchWalletEvents(provider: Eip1193Provider, onChange: () => void): () => void {
  const wallet = provider as Eip1193Provider & EmitsEvents;
  if (typeof wallet.on !== "function") return () => undefined;
  wallet.on("accountsChanged", onChange);
  wallet.on("chainChanged", onChange);
  return () => {
    wallet.removeListener?.("accountsChanged", onChange);
    wallet.removeListener?.("chainChanged", onChange);
  };
}
