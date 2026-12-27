// What a restarted tournament takes from the contract's events: a hand is read to its end, and one without an end is
// never passed off as voided.
import type { Address } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";

const A = `0x${"a".repeat(40)}` as Address;
const B = `0x${"b".repeat(40)}` as Address;

interface Log {
  eventName: string;
  blockNumber: bigint;
  args: Record<string, unknown>;
}

function adapter(logs: Log[], head: bigint, openHandId = 0n) {
  const publicClient = {
    getBlockNumber: async () => head,
    getBlock: async () => ({ timestamp: 1_000_000n }),
    getContractEvents: async (q: { eventName: string; fromBlock: bigint; toBlock: bigint; args: { handId?: bigint } }) =>
      logs.filter(
        (l) => l.eventName === q.eventName && l.blockNumber >= q.fromBlock && l.blockNumber <= q.toBlock && (q.args.handId === undefined || l.args.handId === q.args.handId),
      ),
    readContract: async () => openHandId,
  };
  return createChainAdapter({ publicClient: publicClient as never, relayer: {} as never, relayerAddress: A, handLedger: A, playerVault: A, chainId: 1 });
}

const opened = (handId: bigint, blockNumber: bigint): Log => ({
  eventName: "HandOpened",
  blockNumber,
  args: { table: 9, handId, owners: [A, B], seats: [0, 1], stacks: [1_000n, 1_000n] },
});
const blind = (handId: bigint, blockNumber: bigint, seat: number, amount: bigint): Log => ({ eventName: "BlindPosted", blockNumber, args: { handId, seat, amount } });
const settled = (handId: bigint, blockNumber: bigint): Log => ({ eventName: "HandSettled", blockNumber, args: { handId, payouts: [0n, 300n] } });
const voided = (handId: bigint, blockNumber: bigint): Log => ({ eventName: "HandVoided", blockNumber, args: { handId } });
const rows = [
  { owner: A, stack: 1_000n, stackAfter: 900n },
  { owner: B, stack: 1_000n, stackAfter: 1_100n },
];

describe("settledSince", () => {
  it("gives a settled hand's stacks and leaves a voided hand out", async () => {
    const chain = adapter([opened(5n, 10n), blind(5n, 11n, 0, 100n), blind(5n, 11n, 1, 200n), settled(5n, 12n), opened(6n, 20n), voided(6n, 21n)], 30n);
    expect(await chain.settledSince(9, 0n, 0)).toEqual([{ handId: 5n, rows }]);
  });

  it("reads on to the head for the end of a long hand, with the bets made on the way", async () => {
    const chain = adapter([opened(5n, 10n), blind(5n, 11n, 0, 100n), blind(5n, 2_500n, 1, 200n), settled(5n, 4_500n)], 5_000n);
    expect(await chain.settledSince(9, 0n, 0)).toEqual([{ handId: 5n, rows }]);
  });

  it("fails on a hand with no end, unless it is the table's open hand", async () => {
    const logs = [opened(5n, 10n)];
    await expect(adapter(logs, 30n).settledSince(9, 0n, 0)).rejects.toThrow(/5/);
    await expect(adapter(logs, 30n, 6n).settledSince(9, 0n, 0)).rejects.toThrow(/5/);
    expect(await adapter(logs, 30n, 5n).settledSince(9, 0n, 0)).toEqual([]);
  });
});
