import type { Address, Hex, PublicClient } from "viem";
import type { Deployment } from "./deploy.js";

const SCAN_BATCH_BLOCKS = 10;

const same = (a: Address | null | undefined, b: Address): boolean => a !== null && a !== undefined && a.toLowerCase() === b.toLowerCase();
const isAny = (a: Address | null | undefined, list: readonly Address[]): boolean => list.some((x) => same(a, x));

/**
 * Finds every transaction of a run by reading blocks, so a sender whose hashes the runner never saw (the table relayer
 * inside the server process) is still audited. A transaction belongs to the run when it comes from one of the run's own
 * keys, calls one of its contracts, or is the operator's transfer to a run key or creation of a run contract.
 */
export async function discoverRunHashes(client: PublicClient, deployment: Deployment, players: readonly Address[], from: bigint, to: bigint): Promise<Hex[]> {
  const contracts = [deployment.registry, deployment.vault, deployment.ledger];
  const ownKeys = [...players, deployment.relayer, deployment.treasury];
  const hashes: Hex[] = [];
  for (let start = from; start <= to; start += BigInt(SCAN_BATCH_BLOCKS)) {
    const numbers: bigint[] = [];
    for (let n = start; n < start + BigInt(SCAN_BATCH_BLOCKS) && n <= to; n += 1n) numbers.push(n);
    const blocks = await Promise.all(numbers.map((blockNumber) => client.getBlock({ blockNumber, includeTransactions: true })));
    for (const block of blocks) {
      for (const tx of block.transactions) {
        if (isAny(tx.from, ownKeys) || isAny(tx.to, contracts)) {
          hashes.push(tx.hash);
        } else if (same(tx.from, deployment.operator)) {
          if (isAny(tx.to, ownKeys)) hashes.push(tx.hash);
          else if (tx.to === null || tx.to === undefined) {
            const receipt = await client.getTransactionReceipt({ hash: tx.hash });
            if (isAny(receipt.contractAddress, contracts)) hashes.push(tx.hash);
          }
        }
      }
    }
  }
  return hashes;
}
