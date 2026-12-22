import { createPublicClient, custom, numberToHex, type Address, type PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { auditHead, takeSnapshot } from "../../src/table/auditFetch.js";
import type { Deployment } from "../../src/table/deploy.js";

const RELAYER: Address = `0x${"11".repeat(20)}`;

/** A real viem client on a fake chain. Each relayer transaction is given by its block; `served` is the head the node answers with. */
function chainAt(start: { head: bigint; relayerTxBlocks?: bigint[] }) {
  const chain = { head: start.head, relayerTxBlocks: start.relayerTxBlocks ?? [], headReads: 0, onHeadRead: (): void => undefined };
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    if (method === "eth_blockNumber") {
      chain.headReads += 1;
      const answer = numberToHex(chain.head);
      chain.onHeadRead();
      return answer;
    }
    if (method === "eth_getTransactionCount") {
      const tag = (params as [string, string])[1];
      return numberToHex(tag === "latest" ? chain.relayerTxBlocks.length : chain.relayerTxBlocks.filter((b) => b <= BigInt(tag)).length);
    }
    if (method === "eth_getBalance") return "0x0";
    throw new Error(`unexpected ${method}`);
  };
  return { chain, client: createPublicClient({ transport: custom({ request }) }) as PublicClient };
}

describe("the block the audit reads up to", () => {
  it("is asked of the node again: the client's own answer from a moment ago hides the run's last transactions", async () => {
    const { chain, client } = chainAt({ head: 100n });
    expect(await client.getBlockNumber()).toBe(100n);
    chain.head = 103n;
    // What the audit used before: viem repeats an answer for up to 4 s.
    expect(await client.getBlockNumber()).toBe(100n);
    expect(await auditHead(client, RELAYER, [])).toBe(103n);
  });

  it("is never before the last transaction the runner logged: a node that lags is asked until it has caught up", async () => {
    const { chain, client } = chainAt({ head: 100n });
    chain.onHeadRead = () => void (chain.head += 1n);
    expect(await auditHead(client, RELAYER, [98n, 102n, 101n], { pollMs: 1 })).toBe(102n);
  });

  it("is never before the relayer's last transaction, which the server sent and the runner never saw", async () => {
    const { chain, client } = chainAt({ head: 100n, relayerTxBlocks: [90n, 101n] });
    chain.onHeadRead = () => void (chain.head += 1n);
    expect(await auditHead(client, RELAYER, [95n], { pollMs: 1 })).toBe(101n);
  });

  it("fails instead of auditing a part of the run when the node never gets there", async () => {
    const { client } = chainAt({ head: 100n });
    await expect(auditHead(client, RELAYER, [105n], { pollMs: 1, timeoutMs: 20 })).rejects.toThrow(/block 105/);
  });

  it("a snapshot without a given block does not use the remembered head either", async () => {
    const { chain, client } = chainAt({ head: 100n });
    const reads = { readContract: async () => 0n, getBalance: async () => 0n, getBlockNumber: client.getBlockNumber };
    await client.getBlockNumber();
    chain.head = 103n;
    const deployment = { ledger: RELAYER, vault: RELAYER, treasury: RELAYER, table: 1, config: { maxSeats: 0 } } as unknown as Deployment;
    expect((await takeSnapshot(reads as unknown as PublicClient, deployment, [], "after buy-ins")).block).toBe(103n);
  });
});
