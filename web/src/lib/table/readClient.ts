// Chain reads that need no signature go through a public JSON-RPC client for the table's chain, so they never
// depend on which network the wallet happens to be on. Chain ID and RPC URL come from the packages/shared presets.
import { ADIRI_PRESET_ENV, MAINNET_PRESET, addTelcoinNetwork, ensureTelcoinNetwork, loadTelcoinNetwork, type TableServiceConfig, type TelcoinNetwork } from "@telcoinpoker/shared";
import type { EIP1193Provider } from "viem";
import type { Eip1193Provider } from "../wallet";
import type { ChainContext } from "./chain";

/** The shared preset whose chain ID the table service reports, or null when none matches. */
export function networkForChain(chainId: number): TelcoinNetwork | null {
  for (const preset of [ADIRI_PRESET_ENV, MAINNET_PRESET]) {
    const network = loadTelcoinNetwork(preset);
    if (network.chainId === chainId) return network;
  }
  return null;
}

/** Puts the wallet on the table's chain (adding the network when the wallet lacks it). False when the wallet or the player refused. */
export async function switchWalletToTable(wallet: Eip1193Provider, chainId: number): Promise<boolean> {
  const network = networkForChain(chainId);
  try {
    if (network) await ensureTelcoinNetwork(wallet as EIP1193Provider, network);
    else await wallet.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}` }] });
    return true;
  } catch {
    return false;
  }
}

/**
 * How long the wallet's approval sheet may stay unanswered before the page goes on without it. Well under the three minutes after
 * which the cashier's and the exits' own locks let a button be pressed again (renewKey.ts), so a press never outlives its lock here.
 */
export const NETWORK_UPDATE_WAIT_MS = 60 * 1000;

/** One request per wallet and chain for the life of the page: a wallet that refused, or that the update cannot help, is not asked again. */
const offered = new WeakMap<object, Map<number, Promise<void>>>();

/**
 * For a wallet that is on the table's chain but whose own connection to it (its RPC URL) does not answer: asks the wallet to add the
 * network again, with the preset's connection. MetaMask then offers to update the network and uses the new connection; a wallet that
 * already holds that connection shows nothing. Best effort and never throws: approved, refused, unsupported or unanswered, the caller goes on.
 * Every caller of one page gets the same request: presses made while it is open wait for it, and later ones go straight on.
 */
export function offerNetworkUpdate(wallet: Eip1193Provider, chainId: number): Promise<void> {
  const network = networkForChain(chainId);
  if (!network) return Promise.resolve();
  const byChain = offered.get(wallet) ?? new Map<number, Promise<void>>();
  offered.set(wallet, byChain);
  const earlier = byChain.get(chainId);
  if (earlier) return earlier;
  const offer = askForNetworkUpdate(wallet, network);
  byChain.set(chainId, offer);
  return offer;
}

async function askForNetworkUpdate(wallet: Eip1193Provider, network: TelcoinNetwork): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const waitedLongEnough = new Promise<void>((done) => {
      timer = setTimeout(done, NETWORK_UPDATE_WAIT_MS);
    });
    await Promise.race([addTelcoinNetwork(wallet as EIP1193Provider, network), waitedLongEnough]);
  } catch {
    // The transaction is still offered to the wallet, as it was before this request existed.
  } finally {
    clearTimeout(timer);
  }
}

interface RpcReply {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

/**
 * The read methods the page sends through the public reader (chain.ts, txGuard.ts, tx.ts, seedFlow.ts, useWalletSession.ts); anything else
 * is refused. An estimate is one of them: it runs the call on the node and signs and sends nothing.
 */
export const READ_METHODS: ReadonlySet<string> = new Set([
  "eth_call", "eth_chainId", "eth_getCode", "eth_blockNumber", "eth_getLogs", "eth_getTransactionReceipt", "eth_getBalance",
  "eth_getBlockByNumber", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_estimateGas",
]);

interface QueuedRead {
  call: { jsonrpc: "2.0"; id: number; method: string; params: unknown };
  resolve: (result: unknown) => void;
  reject: (cause: unknown) => void;
}

const TOO_MANY_REQUESTS = 429;

/** An HTTP status that refuses the batch itself; a rate limit or a server failure says nothing about batches. */
const refusesBatch = (status: number): boolean => status >= 400 && status < 500 && status !== TOO_MANY_REQUESTS;

/**
 * A read-only EIP-1193 view of one JSON-RPC endpoint: an allow-list of read methods. Sending or signing anything is refused: only the wallet does that.
 * Reads made together (one Promise.all) go out as one JSON-RPC batch; an endpoint that takes no batch gets them one by one.
 */
export function rpcReader(url: string, fetcher: typeof fetch = fetch): Eip1193Provider {
  let nextId = 1;
  let queue: QueuedRead[] = [];
  let batches = true;

  const post = (body: unknown): Promise<Response> =>
    fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const httpError = (response: Response): Error => new Error(`The chain endpoint answered ${response.status}.`);
  const settle = (read: QueuedRead, reply: RpcReply | undefined): void => {
    if (reply === undefined) read.reject(new Error("The chain endpoint left out an answer."));
    else if (reply.error) read.reject(new Error(reply.error.message ?? "The chain endpoint refused the request."));
    else read.resolve(reply.result);
  };

  const sendOne = async (read: QueuedRead): Promise<void> => {
    try {
      const response = await post(read.call);
      if (!response.ok) throw httpError(response);
      settle(read, (await response.json()) as RpcReply);
    } catch (cause) {
      read.reject(cause);
    }
  };
  /** False when the endpoint takes no batch and the reads still have to be sent. */
  const sendBatch = async (reads: QueuedRead[]): Promise<boolean> => {
    try {
      const response = await post(reads.map((r) => r.call));
      if (!response.ok) {
        if (refusesBatch(response.status)) return false;
        throw httpError(response);
      }
      const replies = (await response.json()) as RpcReply[] | RpcReply;
      if (!Array.isArray(replies)) return false;
      for (const read of reads) settle(read, replies.find((r) => r.id === read.call.id));
    } catch (cause) {
      for (const read of reads) read.reject(cause);
    }
    return true;
  };
  const flush = async (): Promise<void> => {
    const reads = queue;
    queue = [];
    if (batches && reads.length > 1) {
      if (await sendBatch(reads)) return;
      batches = false;
    }
    await Promise.all(reads.map(sendOne));
  };

  return {
    async request({ method, params }) {
      if (!READ_METHODS.has(method)) {
        throw new Error(`The read-only client does not send ${method}.`);
      }
      return new Promise<unknown>((resolve, reject) => {
        queue.push({ call: { jsonrpc: "2.0", id: nextId++, method, params: params ?? [] }, resolve, reject });
        if (queue.length === 1) queueMicrotask(() => void flush());
      });
    },
  };
}

/**
 * The reader for reads that need no signature. On a real chain every read goes through the table's public endpoint, even
 * when the wallet is on that chain: MetaMask answers "latest" from the block its own tracker last saw, which can be many
 * seconds old. Only a local fork (the public endpoint has no table contracts) is read through the wallet, since the wallet
 * is the one that reaches it. `publicHasContracts` is null while that is not yet known; the wallet serves until then.
 */
export function chooseReader(
  wallet: Eip1193Provider | null,
  walletOnTableChain: boolean,
  chainId: number,
  publicHasContracts: boolean | null = null,
): Eip1193Provider | null {
  const url = networkForChain(chainId)?.rpcUrls[0];
  const publicReader = url ? rpcReader(url) : null;
  if (publicHasContracts === true && publicReader) return publicReader;
  if (wallet && walletOnTableChain) return wallet;
  return publicReader ?? wallet;
}

/** True when the table's public endpoint has the hand ledger's code (a real chain), false on a local fork, null when it cannot be read. */
export async function publicHasContracts(config: TableServiceConfig, fetcher?: typeof fetch): Promise<boolean | null> {
  const url = networkForChain(config.chainId)?.rpcUrls[0];
  if (!url) return null;
  try {
    const code = (await rpcReader(url, fetcher).request({ method: "eth_getCode", params: [config.contracts.handLedger, "latest"] })) as string | null;
    return typeof code === "string" && code.length > 2;
  } catch {
    return null;
  }
}

const PROBE_BASE_MS = 1000;
const PROBE_CAP_MS = 15_000;
/** A node that lags behind a fresh deployment says "no code" for a while; after this long the answer is believed (a local fork). */
const NO_CODE_BELIEVED_MS = 2 * 60 * 1000;

/**
 * Asks `publicHasContracts` until the answer is settled and reports each real answer: "true" ends it, "false" ends it after two minutes,
 * and an endpoint that cannot be read is asked again without end (1, 2, 4, 8, then every 15 s). Returns the stop function.
 */
export function watchPublicContracts(config: TableServiceConfig, report: (found: boolean) => void): () => void {
  if (!networkForChain(config.chainId)?.rpcUrls[0]) return () => undefined;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  const startedMs = Date.now();
  const probe = async (): Promise<void> => {
    const found = await publicHasContracts(config);
    if (stopped) return;
    if (found !== null) report(found);
    if (found === true || (found === false && Date.now() - startedMs >= NO_CODE_BELIEVED_MS)) return;
    timer = setTimeout(() => void probe(), Math.min(PROBE_CAP_MS, PROBE_BASE_MS * 2 ** tries));
    tries += 1;
  };
  void probe();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** A chain context for pages with no wallet: reads only, through the table chain's public endpoint. Null when no preset matches. */
export function publicChain(config: TableServiceConfig): ChainContext | null {
  const url = networkForChain(config.chainId)?.rpcUrls[0];
  if (!url) return null;
  const reader = rpcReader(url);
  return { provider: reader, reader, config };
}
