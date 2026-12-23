// The real adapter's blinds: a ledger deployed before the blinds could change is a table with fixed blinds, never an error.
import { handLedgerAbi } from "@telcoinpoker/shared";
import { ContractFunctionExecutionError, ContractFunctionRevertedError, encodeAbiParameters, encodeEventTopics, getAbiItem, toFunctionSelector, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";

const ADDRESS: Address = "0x00000000000000000000000000000000000000a1";
const NEW_CODE: Hex = `0x6080${toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "blindLevelOf" })).slice(2)}60`;
const reverted = (functionName: string) =>
  new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: handLedgerAbi, functionName }), { abi: handLedgerAbi, functionName, args: [1, 1] } as never);

function adapter(blindLevelOf: () => Promise<unknown>, call: () => Promise<unknown> = () => Promise.resolve({}), logs: unknown[] = [], code: Hex = NEW_CODE) {
  const seen = { asked: 0, sent: [] as string[] };
  const getCode = () => (seen.asked++, Promise.resolve(code));
  const readContract = ({ functionName }: { functionName: string }): Promise<unknown> => {
    if (functionName === "blindLevelOf") return blindLevelOf();
    if (functionName === "seatOf") return Promise.resolve([ADDRESS, 1n, false]);
    return Promise.resolve(functionName === "tableConfig" ? { maxSeats: 1, relayer: ADDRESS } : 0n);
  };
  const receipt = { status: "success", blockNumber: 5n, transactionHash: "0xab", blockTimestamp: null, seenAtMs: 0, gasUsed: 1n, effectiveGasPrice: 1n, logs };
  const relayer = { submit: (kind: string) => (seen.sent.push(kind), Promise.resolve(receipt)) };
  const chain = createChainAdapter({ publicClient: { readContract, call, getCode } as never, relayer: relayer as never, relayerAddress: ADDRESS, handLedger: ADDRESS, playerVault: ADDRESS, chainId: 2017 });
  return { chain, seen };
}

describe("the blind level of a table", () => {
  it("is null on an earlier ledger, which is asked once only", async () => {
    const { chain, seen } = adapter(() => Promise.reject(reverted("blindLevelOf")), undefined, [], "0x6080604052");
    expect((await chain.loadTable(1)).blindLevel).toBeNull();
    expect((await chain.loadTable(1)).blindLevel).toBeNull();
    expect(seen.asked).toBe(1);
  });

  it("is not taken for fixed when a node's own error looks like a revert: the read fails and is tried again", async () => {
    let up = false;
    // viem reports a JSON-RPC internal error (-32603) with the same class as a revert.
    const { chain } = adapter(() => (up ? Promise.resolve(2) : Promise.reject(reverted("blindLevelOf"))));
    await expect(chain.loadTable(1)).rejects.toThrow();
    up = true;
    expect((await chain.loadTable(1)).blindLevel).toBe(2);
  });
});

describe("setBlindLevel", () => {
  it("sends nothing when the chain would refuse it", async () => {
    const { chain, seen } = adapter(() => Promise.resolve(0), () => Promise.reject(reverted("setBlindLevel")));
    expect(await chain.setBlindLevel(1, 1)).toBeNull();
    expect(seen.sent).toEqual([]);
  });

  it("returns the blinds the event names", async () => {
    const log = {
      address: ADDRESS,
      topics: encodeEventTopics({ abi: handLedgerAbi, eventName: "BlindsChanged", args: { table: 1 } }),
      data: encodeAbiParameters([{ type: "uint8" }, { type: "uint128" }, { type: "uint128" }], [1, 2n, 4n]),
    };
    const { chain, seen } = adapter(() => Promise.resolve(0), undefined, [log]);
    expect(await chain.setBlindLevel(1, 1)).toEqual({ level: 1, smallBlind: 2n, bigBlind: 4n });
    expect(seen.sent).toEqual(["setBlindLevel"]);
  });
});
