// The viem-backed transport of the relayer. The key lives in the account object here and nowhere else.
import {
  createPublicClient,
  defineChain,
  http,
  TransactionReceiptNotFoundError,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { NATIVE_CURRENCY, type TelcoinNetwork } from "@telcoinpoker/shared";
import { pollReceipt } from "./receiptPoll";
import type { RelayerTransport, TxFields, TxReceipt } from "./relayer";

export const DEFAULT_RECEIPT_POLL_MS = 250;
const HTTP_TIMEOUT_MS = 30_000;
/**
 * A read that got no answer (dropped connection, 429, 5xx, timeout) is tried again, so that a short RPC outage halts no
 * table. viem waits delay * 2^n before retry n (0 to 5): 63 s of waiting in all, plus what the 7 tries take, up to
 * HTTP_TIMEOUT_MS each. A Retry-After header replaces that wait. A revert sent as code 3 or -32000 with HTTP 200 is not retried.
 */
const READ_RETRY_COUNT = 6;
const READ_RETRY_DELAY_MS = 1_000;
const KEY_HEX_DIGITS = 64;

export class SignerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignerError";
  }
}

/** Removes the key, with or without its 0x prefix, in any letter case. */
export function redactKey(text: string, key: Hex): string {
  return text.replace(new RegExp(`(0x)?${key.slice(2, 2 + KEY_HEX_DIGITS)}`, "gi"), "[key]");
}

/** A fresh error built from the redacted text only; the original error object, which may hold the key, is dropped. */
export function sanitizeError(error: unknown, key: Hex): SignerError {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return new SignerError(redactKey(raw, key));
}

export function chainFor(network: TelcoinNetwork, rpcUrl: string): Chain {
  return defineChain({
    id: network.chainId,
    name: network.chainName,
    nativeCurrency: NATIVE_CURRENCY,
    rpcUrls: { default: { http: [rpcUrl] } },
  });
}

/**
 * The table loop's read client. `forPlayers` reads with viem's default retries, about a second of waiting, for what a player
 * waits on: an action has to be answered before its turn is timed out.
 */
export type ReadClient = PublicClient & { forPlayers?: PublicClient };

export interface ViemTransportBundle {
  publicClient: ReadClient;
  address: Address;
  transport: RelayerTransport;
}

export function createViemTransport(input: { chain: Chain; rpcUrl: string; privateKey: Hex; pollMs?: number; readRetryDelayMs?: number }): ViemTransportBundle {
  const { chain, rpcUrl, privateKey } = input;
  const retryDelay = input.readRetryDelayMs ?? READ_RETRY_DELAY_MS;
  const pollMs = input.pollMs ?? DEFAULT_RECEIPT_POLL_MS;
  const account = privateKeyToAccount(privateKey);
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw sanitizeError(error, privateKey);
    }
  };
  const forPlayers = createPublicClient({ chain, transport: http(rpcUrl, { timeout: HTTP_TIMEOUT_MS }) });
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl, { retryCount: READ_RETRY_COUNT, retryDelay, timeout: HTTP_TIMEOUT_MS }) })
    .extend(() => ({ forPlayers }));
  // A retry of eth_sendRawTransaction after a lost response would read as "already known", so sends never retry.
  // Receipt polls do not retry either: pollReceipt has its own pace.
  const once = createPublicClient({ chain, transport: http(rpcUrl, { retryCount: 0, timeout: HTTP_TIMEOUT_MS }) });

  let lastBlock: { number: bigint; timestamp: number } | null = null;
  /** Best effort: the receipt counts without its block's time. The transactions of a burst often share a block. */
  const timestampOf = async (blockNumber: bigint): Promise<number | null> => {
    if (lastBlock?.number === blockNumber) return lastBlock.timestamp;
    try {
      const block = await once.getBlock({ blockNumber });
      lastBlock = { number: blockNumber, timestamp: Number(block.timestamp) };
      return lastBlock.timestamp;
    } catch {
      return null;
    }
  };

  const transport: RelayerTransport = {
    chainId: () => guard(() => publicClient.getChainId()),
    nonceState: () =>
      guard(async () => {
        const [latest, pending] = await Promise.all([
          publicClient.getTransactionCount({ address: account.address, blockTag: "latest" }),
          publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
        ]);
        return { latest, pending };
      }),
    feeData: () =>
      guard(async () => {
        const [block, tip] = await Promise.all([
          publicClient.getBlock({ blockTag: "latest" }),
          publicClient.estimateMaxPriorityFeePerGas().catch(() => 0n),
        ]);
        return { baseFee: block.baseFeePerGas ?? null, tip };
      }),
    sign: (tx: TxFields) => guard(() => account.signTransaction({ ...tx, chainId: chain.id, type: "eip1559" })),
    send: (serializedTransaction) => guard(() => once.sendRawTransaction({ serializedTransaction })),
    receipt: (hash, timeoutMs) =>
      guard(async (): Promise<TxReceipt> => {
        const read = () =>
          once.getTransactionReceipt({ hash }).catch((error: unknown) => {
            if (error instanceof TransactionReceiptNotFoundError) return null;
            throw error;
          });
        const r = await pollReceipt({ read, pollMs, timeoutMs });
        const seenAtMs = Date.now();
        return {
          status: r.status,
          blockNumber: r.blockNumber,
          blockTimestamp: await timestampOf(r.blockNumber),
          seenAtMs,
          transactionHash: r.transactionHash,
          gasUsed: r.gasUsed,
          effectiveGasPrice: r.effectiveGasPrice,
          logs: r.logs.map((l) => ({ address: l.address, data: l.data, topics: l.topics })),
        };
      }),
  };
  return { publicClient, address: account.address, transport };
}
