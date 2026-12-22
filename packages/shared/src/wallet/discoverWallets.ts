import type { EIP1193Provider } from "viem";

/** EIP-6963 wallet metadata. rdns identifies the wallet, e.g. io.metamask. */
export interface WalletInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface DiscoveredWallet {
  info: WalletInfo;
  provider: EIP1193Provider;
}

/** The fallback entry for a legacy wallet that injects window.ethereum but does not announce itself. */
export const INJECTED_RDNS = "injected";

interface WalletWindow {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  dispatchEvent(event: Event): boolean;
  ethereum?: EIP1193Provider;
}

/**
 * Finds browser wallets through EIP-6963 (one entry per installed wallet, so MetaMask is not shadowed
 * by another extension that also writes window.ethereum). Adds window.ethereum when it is not one of the announced providers.
 */
export async function discoverWallets(win: WalletWindow, timeoutMs = 300): Promise<DiscoveredWallet[]> {
  const found = new Map<string, DiscoveredWallet>();
  const onAnnounce = (event: Event) => {
    const detail = (event as CustomEvent<DiscoveredWallet>).detail;
    if (detail?.info?.rdns && detail.provider && !found.has(detail.info.rdns)) found.set(detail.info.rdns, detail);
  };
  win.addEventListener("eip6963:announceProvider", onAnnounce);
  win.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => setTimeout(resolve, timeoutMs));
  win.removeEventListener("eip6963:announceProvider", onAnnounce);

  const wallets = [...found.values()];
  // A legacy wallet that injects window.ethereum without announcing is listed too, unless it is one already announced.
  if (win.ethereum && !wallets.some((w) => w.provider === win.ethereum)) {
    wallets.push({ info: { uuid: INJECTED_RDNS, name: "Browser wallet", icon: "", rdns: INJECTED_RDNS }, provider: win.ethereum });
  }
  return wallets;
}

/**
 * On a phone browser with no wallet, open this page inside the MetaMask app's browser instead.
 * Format per MetaMask deep-link docs: https://metamask.app.link/dapp/<host><path>.
 */
export function metaMaskDeepLink(pageUrl: string): string {
  const url = new URL(pageUrl);
  return `https://metamask.app.link/dapp/${url.host}${url.pathname}${url.search}`;
}
