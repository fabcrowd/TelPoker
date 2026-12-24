// The few calls the chain reader makes, behind an interface that the tests fake, and how a node's refusal of a log range is
// told from any other failure.
import { playerVaultAbi } from "@telcoinpoker/shared";
import { createPublicClient, http, type Address, type Chain, type Hex } from "viem";
import type { Receipt } from "./store";

export interface ChainLog {
  address: string;
  topics: readonly Hex[];
  data: Hex;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: string;
  /** Seconds since the epoch, when the node puts it in the log. */
  blockTimestamp?: bigint;
}

export interface ChainSource {
  head(): Promise<bigint>;
  /** Of these contracts, both ends included. */
  logs(addresses: readonly string[], fromBlock: bigint, toBlock: bigint): Promise<ChainLog[]>;
  /** Seconds since the epoch. */
  blockTime(blockNumber: bigint): Promise<bigint>;
  receipt(txHash: string): Promise<Receipt>;
  /** The contracts the vault works with, in lower case. */
  addresses(vault: string): Promise<{ ledger: string; registry: string }>;
}

const HTTP_TIMEOUT_MS = 10_000;

export function connectChainSource(chain: Chain, rpcUrl: string): ChainSource {
  const client = createPublicClient({ chain, transport: http(rpcUrl, { timeout: HTTP_TIMEOUT_MS, retryCount: 0 }) });
  return {
    // Not viem's cached number: the cursor's "head last seen" must be the node's answer of this round.
    head: () => client.getBlockNumber({ cacheTime: 0 }),
    logs: async (addresses, fromBlock, toBlock) => {
      const logs = await client.getLogs({ address: addresses as Address[], fromBlock, toBlock });
      return logs.map((l) => ({
        address: l.address.toLowerCase(),
        topics: l.topics,
        data: l.data,
        blockNumber: l.blockNumber,
        logIndex: l.logIndex,
        transactionHash: l.transactionHash,
        blockTimestamp: (l as { blockTimestamp?: bigint | null }).blockTimestamp ?? undefined,
      }));
    },
    blockTime: async (blockNumber) => (await client.getBlock({ blockNumber })).timestamp,
    receipt: async (txHash) => {
      const receipt = await client.getTransactionReceipt({ hash: txHash as Hex });
      return { gasUsed: receipt.gasUsed, gasPrice: receipt.effectiveGasPrice, from: receipt.from };
    },
    addresses: async (vault) => {
      const [ledger, registry] = await Promise.all(
        (["tableVault", "registry"] as const).map((functionName) => client.readContract({ address: vault as Address, abi: playerVaultAbi, functionName })),
      );
      return { ledger: String(ledger).toLowerCase(), registry: String(registry).toLowerCase() };
    },
  };
}

const SIZE_WORDS = /block range|range (is )?too (large|wide|big)|too (many|large a number of) (results|logs|blocks)|more than \d+ (results|logs)|response size|results? (is |are )?too large|exceeds? (the )?(max|maximum|limit)[\w ]*(range|results|blocks|logs)/i;
const RATE_WORDS = /rate.?limit|too many requests|request (rate|limit)/i;
/** The JSON-RPC code "limit exceeded", which nodes use for a log query that is too large and also for a rate limit. */
const LIMIT_EXCEEDED = -32005;

/**
 * Whether the node refused a log read because of its size, so that a smaller one may pass. A timeout or a lost connection
 * is never that: viem wraps errors, so every cause is looked at, and a timeout anywhere decides.
 */
export function isRangeRefused(error: unknown): boolean {
  const chain: { name?: string; details?: string; message?: string; code?: unknown; status?: unknown; cause?: unknown }[] = [];
  for (let e = error; typeof e === "object" && e !== null && chain.length < 10; e = (e as { cause?: unknown }).cause) chain.push(e);
  if (chain.some((e) => e.name === "TimeoutError" || e.name === "AbortError" || e.status === 429)) return false;
  // The node's own words where viem kept them: its full message also repeats the request.
  const words = chain.map((e) => e.details || e.message || "").join("\n");
  if (RATE_WORDS.test(words)) return false;
  return SIZE_WORDS.test(words) || chain.some((e) => e.status === 413 || e.code === LIMIT_EXCEEDED);
}
