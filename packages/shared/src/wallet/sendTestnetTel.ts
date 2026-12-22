import { getAddress, isAddress, toHex, zeroAddress, type Address, type EIP1193Provider } from "viem";
import { loadTelcoinNetwork, type TelcoinNetwork } from "../config.js";
import { UserRejectedError } from "./ensureTelcoinNetwork.js";

const CODE_USER_REJECTED = 4001;
const ADIRI_CHAIN_ID = loadTelcoinNetwork({ TELCOIN_NETWORK: "adiri" }).chainId;

export class WrongNetworkError extends Error {
  constructor(chainId: number) {
    super(`Test TEL can only be sent on Adiri (chain ${ADIRI_CHAIN_ID}), not chain ${chainId}`);
    this.name = "WrongNetworkError";
  }
}

export class WalletOnWrongChainError extends Error {
  constructor(walletChainId: string) {
    super(`The wallet is on chain ${walletChainId}, not Adiri (chain ${ADIRI_CHAIN_ID}). Nothing was sent. Switch the wallet to Adiri and try again.`);
    this.name = "WalletOnWrongChainError";
  }
}

export class InvalidRecipientError extends Error {
  constructor(message = "The recipient is not a valid, non-zero address") {
    super(message);
    this.name = "InvalidRecipientError";
  }
}

export class InvalidTestnetAmountError extends Error {
  constructor(message = "The amount must be greater than zero") {
    super(message);
    this.name = "InvalidTestnetAmountError";
  }
}

export class NoConnectedAccountError extends Error {
  constructor(message = "The wallet has no connected account. Connect the wallet first.") {
    super(message);
    this.name = "NoConnectedAccountError";
  }
}

export interface SendTestnetTelParams {
  to: string;
  amountWei: bigint;
}

async function request(provider: EIP1193Provider, method: string, params: unknown[]): Promise<unknown> {
  try {
    return await (provider as { request(a: { method: string; params?: unknown[] }): Promise<unknown> }).request({ method, params });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === CODE_USER_REJECTED) throw new UserRejectedError();
    throw err;
  }
}

/** Sends native testnet TEL from the connected wallet account to `to`. Adiri only; returns the transaction hash. */
export async function sendTestnetTel(provider: EIP1193Provider, network: TelcoinNetwork, { to, amountWei }: SendTestnetTelParams): Promise<string> {
  if (network.chainId !== ADIRI_CHAIN_ID) throw new WrongNetworkError(network.chainId);
  if (!isAddress(to) || getAddress(to) === getAddress(zeroAddress)) throw new InvalidRecipientError();
  if (amountWei <= 0n) throw new InvalidTestnetAmountError();

  const walletChainId = await request(provider, "eth_chainId", []);
  if (typeof walletChainId !== "string" || parseInt(walletChainId, 16) !== ADIRI_CHAIN_ID) {
    throw new WalletOnWrongChainError(String(walletChainId));
  }

  const accounts = await request(provider, "eth_accounts", []);
  const from = Array.isArray(accounts) ? accounts[0] : undefined;
  if (typeof from !== "string" || !isAddress(from)) throw new NoConnectedAccountError();

  const hash = await request(provider, "eth_sendTransaction", [{ from: getAddress(from) as Address, to: getAddress(to), value: toHex(amountWei) }]);
  if (typeof hash !== "string") throw new Error("The wallet returned no transaction hash");
  return hash;
}
