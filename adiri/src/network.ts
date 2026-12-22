import { loadTelcoinNetwork, type TelcoinNetwork } from "@telcoinpoker/shared";
import { defineChain, type Chain } from "viem";

// Network values come only from the shared presets. The env passed in is exactly {TELCOIN_NETWORK}, so no ambient
// TELCOIN_* variable can override the chain ID, RPC or explorer.
export const ADIRI: TelcoinNetwork = loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" });
export const MAINNET: TelcoinNetwork = loadTelcoinNetwork({ TELCOIN_NETWORK: "mainnet" });

export function toChain(network: TelcoinNetwork): Chain {
  const rpc = network.rpcUrls[0];
  if (rpc === undefined) throw new Error("preset has no RPC URL");
  return defineChain({
    id: network.chainId,
    name: network.chainName,
    nativeCurrency: network.nativeCurrency,
    rpcUrls: { default: { http: [...network.rpcUrls] } },
    ...(network.blockExplorerUrls?.[0] !== undefined
      ? { blockExplorers: { default: { name: "Telcoin Explorer", url: network.blockExplorerUrls[0] } } }
      : {}),
  });
}

export const adiriChain: Chain = toChain(ADIRI);
export const mainnetChain: Chain = toChain(MAINNET);

export function explorerRoot(network: TelcoinNetwork): string {
  const url = network.blockExplorerUrls?.[0];
  if (url === undefined) throw new Error("preset has no explorer URL");
  return url.replace(/\/+$/, "");
}
