// What each player holds on the chain: their own wallet and their lobby balance in PlayerVault. Reads only.
import { playerVaultAbi } from "@telcoinpoker/shared";
import { createPublicClient, http, type Address, type Chain } from "viem";

export interface Held {
  wallet: bigint;
  lobby: bigint;
}
export type BalanceReader = (addresses: readonly string[]) => Promise<ReadonlyMap<string, Held>>;

/** The page refreshes every 15 s; the RPC is shared with the tables, so an answer is used for a little longer than that. */
const FRESH_MS = 20_000;
/** Short and without a retry: a page about an outage must not wait for the chain. */
const HTTP_TIMEOUT_MS = 4_000;

/** An address whose balance could not be read is missing from the answer. */
export function createBalanceReader(chain: Chain, rpcUrl: string, vault: Address, now: () => number = Date.now): BalanceReader {
  // One HTTP request for the whole page instead of two for each player.
  const client = createPublicClient({ chain, transport: http(rpcUrl, { batch: true, timeout: HTTP_TIMEOUT_MS, retryCount: 0 }) });
  const cache = new Map<string, { at: number; held: Held }>();
  return async (addresses) => {
    const found = new Map<string, Held>();
    await Promise.all(
      addresses.map(async (key) => {
        const known = cache.get(key);
        if (known !== undefined && now() - known.at < FRESH_MS) return void found.set(key, known.held);
        const address = key as Address;
        try {
          const [wallet, lobby] = await Promise.all([
            client.getBalance({ address }),
            client.readContract({ address: vault, abi: playerVaultAbi, functionName: "lobbyBalance", args: [address] }),
          ]);
          const held = { wallet, lobby };
          cache.set(key, { at: now(), held });
          found.set(key, held);
        } catch {
          cache.delete(key); // shown as "–"
        }
      }),
    );
    return found;
  };
}
