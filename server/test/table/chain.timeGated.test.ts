// The real adapter's reading of a reverted time-gated call: revert data built from the HandLedger ABI, decoded by chain.ts.
import { handLedgerAbi } from "@telcoinpoker/shared";
import { BaseError, CallExecutionError, encodeErrorResult, ExecutionRevertedError, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { TimeGatedRevertError, type CallKind } from "../../src/table/relayer";
import { SupersededError } from "../../src/table/timeGate";
import { HaltedError, TooEarlyError, type ChainAdapter } from "../../src/table/types";

const ADDRESS: Address = "0x00000000000000000000000000000000000000a1";
const TX: Hex = `0x${"ab".repeat(32)}`;
const REVERTED_IN = 77n;

type LedgerError = "BadPhase" | "TooEarly" | "NotVoidable" | "UnknownHand";

/** An adapter whose relayer reports the call as included and reverted, and whose node answers the replay with `errorName`. */
function adapterReverting(errorName: LedgerError, rpcFailures = 0): { chain: ChainAdapter; halts: string[]; replayedAt: (bigint | undefined)[] } {
  const halts: string[] = [];
  const replayedAt: (bigint | undefined)[] = [];
  const publicClient = {
    call: ({ blockNumber }: { blockNumber?: bigint }) => {
      replayedAt.push(blockNumber);
      if (replayedAt.length <= rpcFailures) return Promise.reject(new Error("fetch failed"));
      const cause = Object.assign(new BaseError("rpc error"), { data: encodeErrorResult({ abi: handLedgerAbi, errorName }) });
      return Promise.reject(new CallExecutionError(new ExecutionRevertedError({ cause, message: "execution reverted" }), { to: ADDRESS } as never));
    },
  };
  const relayer = {
    submit: (kind: CallKind) => Promise.reject(new TimeGatedRevertError(kind, REVERTED_IN, TX)),
    halt: (reason: string) => halts.push(reason),
  };
  const chain = createChainAdapter({
    publicClient: publicClient as never,
    relayer: relayer as never,
    relayerAddress: ADDRESS,
    handLedger: ADDRESS,
    playerVault: ADDRESS,
    chainId: 2017,
    replayRetryMs: 1,
  });
  return { chain, halts, replayedAt };
}

describe("a reverted timeout", () => {
  it("is superseded, not a halt, when the hand already left Betting (BadPhase)", async () => {
    const { chain, halts, replayedAt } = adapterReverting("BadPhase");
    await expect(chain.timeout(1n)).rejects.toBeInstanceOf(SupersededError);
    expect(halts).toEqual([]);
    expect(replayedAt).toEqual([REVERTED_IN]);
  });

  it("is retriable when it was too early", async () => {
    const { chain, halts } = adapterReverting("TooEarly");
    await expect(chain.timeout(1n)).rejects.toBeInstanceOf(TooEarlyError);
    expect(halts).toEqual([]);
  });

  it("halts for any other reason", async () => {
    const { chain, halts } = adapterReverting("UnknownHand");
    await expect(chain.timeout(1n)).rejects.toBeInstanceOf(HaltedError);
    expect(halts).toHaveLength(1);
  });
});

describe("an RPC error while the revert is being classified", () => {
  it("is asked again, and the answer counts", async () => {
    const { chain, halts, replayedAt } = adapterReverting("TooEarly", 1);
    await expect(chain.timeout(1n)).rejects.toBeInstanceOf(TooEarlyError);
    expect(halts).toEqual([]);
    expect(replayedAt).toEqual([REVERTED_IN, REVERTED_IN]);
  });

  it("halts when it never stops, after a bounded number of tries", async () => {
    const { chain, halts, replayedAt } = adapterReverting("TooEarly", 1_000);
    await expect(chain.timeout(1n)).rejects.toBeInstanceOf(HaltedError);
    expect(halts).toHaveLength(1);
    expect(replayedAt).toHaveLength(6);
  });
});

describe("a reverted voidHand", () => {
  it("is retriable on NotVoidable: too early, or the hand moved on, which the caller re-reads", async () => {
    const { chain, halts } = adapterReverting("NotVoidable");
    await expect(chain.voidHand(1n)).rejects.toBeInstanceOf(TooEarlyError);
    expect(halts).toEqual([]);
  });

  it("halts for any other reason", async () => {
    const { chain, halts } = adapterReverting("UnknownHand");
    await expect(chain.voidHand(1n)).rejects.toBeInstanceOf(HaltedError);
    expect(halts).toHaveLength(1);
  });
});
