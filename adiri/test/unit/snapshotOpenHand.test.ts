import type { Address, PublicClient } from "viem";
import { describe, expect, it } from "vitest";
import { takeSnapshot } from "../../src/table/auditFetch.js";
import { snapshotProblems } from "../../src/table/auditMoney.js";
import type { AuditInput } from "../../src/table/auditTypes.js";
import type { Deployment } from "../../src/table/deploy.js";

const LEDGER = "0x00000000000000000000000000000000000000a1" as Address;
const VAULT = "0x00000000000000000000000000000000000000a2" as Address;
const TREASURY = "0x00000000000000000000000000000000000000a3" as Address;
const PLAYERS = ["0x00000000000000000000000000000000000000b1", "0x00000000000000000000000000000000000000b2"] as Address[];
const SMALL = 500_000_000_000_000n;
const BIG = 1_000_000_000_000_000n;
const HEAD = 900n;

interface ReadArgs {
  functionName: string;
  args?: readonly unknown[];
  blockNumber?: bigint;
}

/** A chain with two seated players and, when `open`, a hand whose blinds are posted: the blinds have left the stacks. */
function fakeClient(open: boolean, seen: (bigint | undefined)[]): PublicClient {
  const stacks = [20n * BIG - (open ? SMALL : 0n), 50n * BIG - (open ? BIG : 0n)];
  const committed = open ? [SMALL, BIG] : [0n, 0n];
  const ledger = stacks[0]! + stacks[1]! + committed[0]! + committed[1]!;
  const client = {
    getBlockNumber: async () => HEAD,
    getBalance: async ({ address, blockNumber }: { address: Address; blockNumber?: bigint }) => {
      seen.push(blockNumber);
      return address === LEDGER ? ledger : address === VAULT ? 7n : 0n;
    },
    readContract: async ({ functionName, args, blockNumber }: ReadArgs) => {
      seen.push(blockNumber);
      if (functionName === "unsweptRake" || functionName === "unclaimedHandFees") return 0n;
      if (functionName === "openHandOf") return open ? 42n : 0n;
      if (functionName === "handView") return [4, 1, 0, BIG, 0, stacks, committed, 0, 0];
      if (functionName === "seatOf") return [LEDGER, stacks[Number(args?.[1])] ?? 0n, false];
      if (functionName === "lobbyBalance") return args?.[0] === PLAYERS[0] ? 3n : 4n;
      throw new Error(`unexpected read ${functionName}`);
    },
  };
  return client as unknown as PublicClient;
}

const deployment = { ledger: LEDGER, vault: VAULT, treasury: TREASURY, table: 1, config: { maxSeats: 6 } } as unknown as Deployment;
const problemsOf = (snapshot: Awaited<ReturnType<typeof takeSnapshot>>): string[] => snapshotProblems({ snapshots: [snapshot], logs: [] } as unknown as AuditInput);

describe("balance snapshot", () => {
  it("balances while a hand has blinds posted, because the committed chips are counted", async () => {
    const snapshot = await takeSnapshot(fakeClient(true, []), deployment, PLAYERS, "mid hand");
    expect(snapshot.committed).toBe(SMALL + BIG);
    expect(problemsOf(snapshot)).toEqual([]);
  });

  it("does not balance when the committed chips are left out of the snapshot", async () => {
    const snapshot = await takeSnapshot(fakeClient(true, []), deployment, PLAYERS, "committed left out");
    const problems = problemsOf({ ...snapshot, committed: 0n });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/HandLedger holds/);
  });

  it("still balances with no hand open", async () => {
    const snapshot = await takeSnapshot(fakeClient(false, []), deployment, PLAYERS, "idle");
    expect(snapshot.committed).toBe(0n);
    expect(problemsOf(snapshot)).toEqual([]);
  });

  it("reads every value at the one block it reports", async () => {
    const seen: (bigint | undefined)[] = [];
    const snapshot = await takeSnapshot(fakeClient(true, seen), deployment, PLAYERS, "pinned");
    expect(snapshot.block).toBe(HEAD);
    expect(seen.length).toBeGreaterThan(8);
    expect(seen.every((b) => b === HEAD)).toBe(true);
  });

  it("still reports a ledger that holds chips nobody owns", async () => {
    const snapshot = await takeSnapshot(fakeClient(true, []), deployment, PLAYERS, "off by one");
    expect(problemsOf({ ...snapshot, ledgerBalance: snapshot.ledgerBalance + 1n })).toHaveLength(1);
  });
});
