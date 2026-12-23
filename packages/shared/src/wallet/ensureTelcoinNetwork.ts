import { getAddress, isAddress, type Address, type EIP1193Provider } from "viem";
import type { TelcoinNetwork } from "../config.js";

const CODE_UNRECOGNIZED_CHAIN = 4902;
const CODE_USER_REJECTED = 4001;
const CODE_REQUEST_PENDING = -32002;
const CODE_UNAUTHORIZED = 4100;
const CODE_INTERNAL = -32603;

export class UserRejectedError extends Error {
  constructor(message = "The request was rejected in the wallet") {
    super(message);
    this.name = "UserRejectedError";
  }
}

export class WalletRequestPendingError extends Error {
  constructor(message = "A request is already pending in your wallet. Open the wallet and approve or reject it, then try again.") {
    super(message);
    this.name = "WalletRequestPendingError";
  }
}

export class WalletNotConnectedError extends Error {
  constructor(message = "This site is not connected to your wallet yet. Connect the wallet first.") {
    super(message);
    this.name = "WalletNotConnectedError";
  }
}

export type EnsureNetworkResult = "already" | "switched" | "added";

function hasCode(err: unknown, code: number): boolean {
  const e = err as { code?: unknown; data?: { originalError?: { code?: unknown } } } | null;
  return e?.code === code || e?.data?.originalError?.code === code;
}

function isUnrecognizedChain(err: unknown): boolean {
  if (hasCode(err, CODE_UNRECOGNIZED_CHAIN)) return true;
  // Some wallets answer an unknown chain with a generic internal error instead of 4902.
  const message = (err as { message?: unknown } | null)?.message;
  return hasCode(err, CODE_INTERNAL) && typeof message === "string" && /unrecognized chain|not been added|not added/i.test(message);
}

async function request(provider: EIP1193Provider, method: string, params: unknown[]): Promise<unknown> {
  try {
    return await (provider as { request(a: { method: string; params?: unknown[] }): Promise<unknown> }).request({ method, params });
  } catch (err) {
    if (hasCode(err, CODE_USER_REJECTED)) throw new UserRejectedError();
    if (hasCode(err, CODE_REQUEST_PENDING)) throw new WalletRequestPendingError();
    if (hasCode(err, CODE_UNAUTHORIZED)) throw new WalletNotConnectedError();
    throw err;
  }
}

/**
 * Asks the wallet to add the network. A wallet that already holds the chain under another RPC URL offers to change it to this one
 * (MetaMask does, and then uses it); a wallet that holds the same URL shows nothing.
 */
export async function addTelcoinNetwork(provider: EIP1193Provider, network: TelcoinNetwork): Promise<void> {
  await request(provider, "wallet_addEthereumChain", [
    {
      chainId: `0x${network.chainId.toString(16)}`,
      chainName: network.chainName,
      nativeCurrency: network.nativeCurrency,
      rpcUrls: network.rpcUrls,
      ...(network.blockExplorerUrls ? { blockExplorerUrls: network.blockExplorerUrls } : {}),
    },
  ]);
}

/** Adds (if needed) and switches the wallet to Telcoin Network. */
export async function ensureTelcoinNetwork(provider: EIP1193Provider, network: TelcoinNetwork): Promise<EnsureNetworkResult> {
  const hexChainId = `0x${network.chainId.toString(16)}`;
  const current = await request(provider, "eth_chainId", []);
  if (typeof current === "string" && parseInt(current, 16) === network.chainId) return "already";

  try {
    await request(provider, "wallet_switchEthereumChain", [{ chainId: hexChainId }]);
    return "switched";
  } catch (err) {
    if (!isUnrecognizedChain(err)) throw err;
  }

  await addTelcoinNetwork(provider, network);
  await request(provider, "wallet_switchEthereumChain", [{ chainId: hexChainId }]);
  return "added";
}

export interface ConnectResult {
  account: Address;
  network: EnsureNetworkResult;
}

/**
 * The one-click "Connect and add Telcoin Network" flow. MetaMask answers 4100 to wallet_switchEthereumChain
 * from a site that is not connected, so the site connects first (eth_requestAccounts), then switches or adds.
 */
export async function connectTelcoinWallet(provider: EIP1193Provider, network: TelcoinNetwork): Promise<ConnectResult> {
  const accounts = await request(provider, "eth_requestAccounts", []);
  const account = Array.isArray(accounts) ? accounts[0] : undefined;
  if (typeof account !== "string" || !isAddress(account)) throw new WalletNotConnectedError("The wallet returned no account");
  return { account: getAddress(account), network: await ensureTelcoinNetwork(provider, network) };
}
