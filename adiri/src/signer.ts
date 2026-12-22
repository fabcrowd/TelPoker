import {
  createWalletClient,
  type Account,
  type Address,
  type Chain,
  type Hash,
  type Hex,
  type PublicClient,
  type Transport,
  type TransactionReceipt,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createReadClient, limitedTransport } from "./client.js";
import { loadTestKey } from "./key.js";
import { rpcUrlFor, type Mode } from "./mode.js";
import { ADIRI, adiriChain } from "./network.js";

/** Real Adiri blocks are irregular (measured: median 11 s, p95 81 s, max 367 s), so a receipt wait must outlast the worst gap. */
export const RECEIPT_TIMEOUT_MS = 600_000;

/** Error whose message and cause never contain the key text. */
export class SignerError extends Error {
  constructor(message: string, cause?: Error) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "SignerError";
  }
}

/** Removes the key, with or without its 0x prefix, in any letter case. */
export function redactKey(text: string, key: Hex): string {
  // The key is 64 hex digits, so it is safe to use as a pattern; the prefix is optional, the case is not significant.
  return text.replace(new RegExp(`(0x)?${key.slice(2)}`, "gi"), "[key]");
}

/** Builds a fresh error from the redacted text only; the original error object is dropped. */
export function sanitizeError(error: unknown, key: Hex): SignerError {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const message = redactKey(raw, key);
  const stack = error instanceof Error && error.stack ? redactKey(error.stack, key) : undefined;
  const cause = new Error(message);
  if (stack !== undefined) cause.stack = stack;
  return new SignerError(message, cause);
}

export interface TxRequest {
  to?: Address;
  data?: Hex;
  value?: bigint;
  gas?: bigint;
  nonce?: number;
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
}

export interface Signer {
  readonly address: Address;
  readonly account: Account;
  readonly chain: Chain;
  readonly publicClient: PublicClient;
  readonly walletClient: WalletClient;
  /** Runs fn; any error is rethrown as a SignerError with the key removed. */
  guard<T>(fn: () => Promise<T>): Promise<T>;
  send(request: TxRequest): Promise<Hash>;
  waitForReceipt(hash: Hash, timeoutMs?: number): Promise<TransactionReceipt>;
}

export interface CreateSignerOptions {
  mode: Mode;
  /** Tests inject a transport and a key; real runs read both from the environment and the key file. */
  transport?: Transport;
  key?: Hex;
}

/** Reads eth_chainId first and refuses to return a signer unless it equals the Adiri preset's chain ID. */
export async function createSigner(options: CreateSignerOptions): Promise<Signer> {
  const key = options.key ?? loadTestKey();
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw sanitizeError(error, key);
    }
  };
  const transport = options.transport ?? limitedTransport(rpcUrlFor(options.mode));
  const publicClient = createReadClient(options.mode, transport);
  const chainId = await guard(() => publicClient.getChainId());
  if (chainId !== ADIRI.chainId) {
    throw new SignerError(`Refusing to sign: the RPC reports chain ${chainId}, the Adiri preset is ${ADIRI.chainId}`);
  }
  const account = privateKeyToAccount(key);
  const walletClient = createWalletClient({ account, chain: adiriChain, transport });
  return {
    address: account.address,
    account,
    chain: adiriChain,
    publicClient,
    walletClient,
    guard,
    send: (request) => guard(() => walletClient.sendTransaction({ ...request, account, chain: adiriChain })),
    waitForReceipt: (hash, timeoutMs = RECEIPT_TIMEOUT_MS) =>
      guard(() => publicClient.waitForTransactionReceipt({ hash, pollingInterval: 1_000, timeout: timeoutMs })),
  };
}
