// What the AdminPass contract says: who holds a pass and who may issue one. Reads only.
import { adminPassAbi } from "@telcoinpoker/shared";
import { createPublicClient, http, type Address, type Chain } from "viem";

export interface PassReader {
  holds(address: string): Promise<boolean>;
  /** By pass number. Addresses in lower case. */
  holders(): Promise<{ address: string; id: bigint }[]>;
  issuer(): Promise<string>;
}

const HTTP_TIMEOUT_MS = 10_000;

export function connectPass(chain: Chain, rpcUrl: string, passAddress: Address): PassReader {
  // No retry inside viem: a person is waiting for the page and can reload it.
  const client = createPublicClient({ chain, transport: http(rpcUrl, { batch: true, timeout: HTTP_TIMEOUT_MS, retryCount: 0 }) });
  const contract = { address: passAddress, abi: adminPassAbi } as const;
  return {
    holds: async (address) => (await client.readContract({ ...contract, functionName: "balanceOf", args: [address as Address] })) > 0n,
    holders: async () => {
      const wallets = await client.readContract({ ...contract, functionName: "holders" });
      const found = await Promise.all(wallets.map(async (who) => ({ address: who.toLowerCase(), id: await client.readContract({ ...contract, functionName: "passOf", args: [who] }) })));
      // A pass revoked between the two reads has the number 0.
      return found.filter((h) => h.id !== 0n).sort((a, b) => (a.id < b.id ? -1 : 1));
    },
    issuer: async () => (await client.readContract({ ...contract, functionName: "issuer" })).toLowerCase(),
  };
}
