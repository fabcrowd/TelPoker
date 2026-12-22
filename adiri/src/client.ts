import { createPublicClient, custom, http, type EIP1193RequestFn, type PublicClient, type Transport } from "viem";
import { adiriChain } from "./network.js";
import type { Mode } from "./mode.js";
import { rpcUrlFor } from "./mode.js";
import { createLimiter, type Limiter } from "./rate.js";

// One limiter for the whole process, so every client together stays under RATE_LIMIT_PER_SECOND.
const processLimiter: Limiter = createLimiter();

/** HTTP transport whose every request first waits for a slot from the limiter. */
export function limitedTransport(url: string, limiter: Limiter = processLimiter): Transport {
  const inner = http(url, { retryCount: 3, retryDelay: 400, timeout: 30_000 })({ retryCount: 0 });
  // A retry of eth_sendRawTransaction after a lost response would come back as "already known" and read as a failure.
  const sender = http(url, { retryCount: 0, timeout: 30_000 })({ retryCount: 0 });
  const request: EIP1193RequestFn = (async (args: { method: string; params?: unknown }) => {
    await limiter();
    const target = args.method === "eth_sendRawTransaction" ? sender : inner;
    return target.request(args as Parameters<typeof inner.request>[0]);
  }) as EIP1193RequestFn;
  return custom({ request });
}

export function createReadClient(mode: Mode, transport?: Transport): PublicClient {
  // cacheTime 0: viem otherwise repeats a block number for up to 4 s, and a read up to that block misses what was mined since.
  return createPublicClient({ chain: adiriChain, transport: transport ?? limitedTransport(rpcUrlFor(mode)), cacheTime: 0 });
}
