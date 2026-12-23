// The faucet's own wallet on the chain. It shares nothing with the relayer: another key, another nonce line.
import { createPublicClient, createWalletClient, http, keccak256, TransactionReceiptNotFoundError, type Address, type Chain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { pollReceipt } from "../table/receiptPoll";
import { sanitizeError } from "../table/viemTransport";

export type TransferStatus = "success" | "reverted";

/** A transfer that is signed and not yet broadcast; its hash is already known. */
export interface SignedTransfer {
  nonce: number;
  hash: Hex;
  serialized: Hex;
}

export interface FaucetWallet {
  readonly address: Address;
  balance(): Promise<bigint>;
  /** The most the gas of one plain transfer can cost now. */
  transferGasWei(): Promise<bigint>;
  /** Signs at the account's pending nonce. Nothing reaches the node's pool. */
  prepare(to: Address, value: bigint): Promise<SignedTransfer>;
  /** A rejection does not say that the node lacks the transfer. */
  broadcast(serialized: Hex): Promise<void>;
  /** How many of the account's nonces are used by mined transactions. */
  minedCount(): Promise<number>;
  /** Waits for the receipt; rejects when none arrives in time. */
  receiptStatus(hash: Hex): Promise<TransferStatus>;
  /** One look: null while the chain has not included the transfer. */
  findReceipt(hash: Hex): Promise<TransferStatus | null>;
}

/**
 * The gas limit of every claim and of the balance check: a plain transfer to an ordinary account. Fixed, so no estimate can
 * be inflated by the recipient; a recipient that needs more is not supported and its transfer reverts.
 */
const TRANSFER_GAS = 21_000n;
const HTTP_TIMEOUT_MS = 30_000;

export function createFaucetWallet(input: { chain: Chain; rpcUrl: string; privateKey: Hex; receiptTimeoutMs: number; pollMs: number }): FaucetWallet {
  const { chain, rpcUrl, privateKey, receiptTimeoutMs, pollMs } = input;
  const account = privateKeyToAccount(privateKey);
  const reader = createPublicClient({ chain, transport: http(rpcUrl, { timeout: HTTP_TIMEOUT_MS }) });
  // A retried send after a lost response reads as "already known" and would look like a failure; polls pace themselves.
  const transport = http(rpcUrl, { retryCount: 0, timeout: HTTP_TIMEOUT_MS });
  const once = createPublicClient({ chain, transport });
  const signer = createWalletClient({ account, chain, transport });
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw sanitizeError(error, privateKey);
    }
  };
  const readReceipt = (hash: Hex) =>
    once.getTransactionReceipt({ hash }).catch((error: unknown) => {
      if (error instanceof TransactionReceiptNotFoundError) return null;
      throw error;
    });
  return {
    address: account.address,
    balance: () => guard(() => reader.getBalance({ address: account.address })),
    transferGasWei: () => guard(async () => (await reader.estimateFeesPerGas()).maxFeePerGas * TRANSFER_GAS),
    prepare: (to, value) =>
      guard(async () => {
        const nonce = await once.getTransactionCount({ address: account.address, blockTag: "pending" });
        const request = await signer.prepareTransactionRequest({ to, value, nonce, gas: TRANSFER_GAS });
        const serialized = await signer.signTransaction(request);
        return { nonce, serialized, hash: keccak256(serialized) };
      }),
    broadcast: (serialized) =>
      guard(async () => {
        await signer.sendRawTransaction({ serializedTransaction: serialized });
      }),
    minedCount: () => guard(() => once.getTransactionCount({ address: account.address, blockTag: "latest" })),
    receiptStatus: (hash) => guard(async () => (await pollReceipt({ read: () => readReceipt(hash), pollMs, timeoutMs: receiptTimeoutMs })).status),
    findReceipt: (hash) => guard(async () => (await readReceipt(hash))?.status ?? null),
  };
}
