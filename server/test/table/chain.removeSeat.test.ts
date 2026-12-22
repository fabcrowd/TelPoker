// The real adapter's removeSeat: simulated first, so a seat that is already gone costs no reverted transaction.
import { handLedgerAbi } from "@telcoinpoker/shared";
import { BaseError, CallExecutionError, encodeErrorResult, ExecutionRevertedError, type Address } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { CallRevertedError, type ChainAdapter } from "../../src/table/types";

const ADDRESS: Address = "0x00000000000000000000000000000000000000a1";
const RECEIPT = { status: "success", blockNumber: 5n, transactionHash: "0xab", blockTimestamp: null, seenAtMs: 0, gasUsed: 1n, effectiveGasPrice: 1n, logs: [] };

function adapter(call: () => Promise<unknown>): { chain: ChainAdapter; sent: string[] } {
  const sent: string[] = [];
  const relayer = {
    submit: (kind: string) => {
      sent.push(kind);
      return Promise.resolve(RECEIPT);
    },
  };
  const chain = createChainAdapter({ publicClient: { call } as never, relayer: relayer as never, relayerAddress: ADDRESS, handLedger: ADDRESS, playerVault: ADDRESS, chainId: 2017 });
  return { chain, sent };
}

describe("removeSeat", () => {
  it("sends nothing and reports the refusal when the chain would revert it", async () => {
    const cause = Object.assign(new BaseError("rpc error"), { data: encodeErrorResult({ abi: handLedgerAbi, errorName: "NotSeated" }) });
    const { chain, sent } = adapter(() => Promise.reject(new CallExecutionError(new ExecutionRevertedError({ cause, message: "execution reverted" }), { to: ADDRESS } as never)));
    await expect(chain.removeSeat(1, 2)).rejects.toBeInstanceOf(CallRevertedError);
    expect(sent).toEqual([]);
  });

  it("sends it when the simulation passes, and also when the node could not answer the simulation", async () => {
    for (const call of [() => Promise.resolve({}), () => Promise.reject(new Error("fetch failed"))]) {
      const { chain, sent } = adapter(call);
      await expect(chain.removeSeat(1, 2)).resolves.toMatchObject({ blockNumber: 5n });
      expect(sent).toEqual(["removeSeat"]);
    }
  });
});
