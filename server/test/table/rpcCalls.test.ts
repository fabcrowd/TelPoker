// How many RPC calls one player action costs, counted on the real transport, relayer and adapter against a fake node.
import { handLedgerAbi } from "@telcoinpoker/shared";
import { encodeAbiParameters, encodeErrorResult, encodeEventTopics, encodeFunctionResult, parseTransaction, toFunctionSelector, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { afterEach, describe, expect, it } from "vitest";
import { createChainAdapter } from "../../src/table/chain";
import { Relayer } from "../../src/table/relayer";
import { HaltedError, type ActCall, type ChainAdapter } from "../../src/table/types";
import { chainFor, createViemTransport } from "../../src/table/viemTransport";
import { BLOCK_TIMESTAMP, FakeRpc } from "./fakeRpc";

const LEDGER: Address = "0x00000000000000000000000000000000000000a1";
const HAND = 5n;

let rpc: FakeRpc | null = null;
afterEach(() => rpc?.stop());

const actedLog = (): object => ({
  address: LEDGER,
  topics: encodeEventTopics({ abi: handLedgerAbi, eventName: "Acted", args: { handId: HAND } }),
  data: encodeAbiParameters(
    [{ type: "uint32" }, { type: "uint8" }, { type: "uint8" }, { type: "uint128" }, { type: "uint128" }, { type: "bool" }],
    [0, 1, 2, 0n, 10n, false],
  ),
  blockNumber: "0x10", blockHash: `0x${"cd".repeat(32)}`, transactionHash: `0x${"ef".repeat(32)}`, transactionIndex: "0x0", logIndex: "0x0", removed: false,
});

const view = encodeFunctionResult({ abi: handLedgerAbi, functionName: "handView", result: [4, 1, 0, 0n, 1, [1n, 1n], [0n, 0n], 0, 0] });
const meta = encodeFunctionResult({
  abi: handLedgerAbi, functionName: "handMeta",
  result: [`0x${"00".repeat(32)}`, BigInt(BLOCK_TIMESTAMP), 0, 1, 0, 0n, 0, [0, 1], [LEDGER, LEDGER], [0n, 0n]],
});
const selector = (name: "handView" | "handMeta"): Hex => toFunctionSelector(handLedgerAbi.find((x) => x.type === "function" && x.name === name) as never);

async function adapter(node: FakeRpc): Promise<ChainAdapter> {
  node.logs = [actedLog()];
  node.override = (call) => {
    if (call.method !== "eth_call") return undefined;
    const data = (call.params[0] as { data: Hex }).data;
    if (data.startsWith(selector("handView"))) return { result: view };
    if (data.startsWith(selector("handMeta"))) return { result: meta };
    return undefined;
  };
  const chain = chainFor({ chainId: 2017, chainName: "fake" } as never, node.url);
  const { publicClient, address, transport } = createViemTransport({ chain, rpcUrl: node.url, privateKey: generatePrivateKey(), pollMs: 100 });
  const relayer = await Relayer.create({ transport, expectedChainId: 2017 });
  return createChainAdapter({ publicClient, relayer, relayerAddress: address, handLedger: LEDGER, playerVault: LEDGER, chainId: 2017 });
}

describe("the streets of a run-out", () => {
  const STREETS = [{ street: 1, data: "0x010203" }, { street: 2, data: "0x04" }, { street: 3, data: "0x05" }] as const;

  it("go out back to back, before the first receipt is asked for", async () => {
    rpc = await new FakeRpc().start();
    const chain = await adapter(rpc);
    const from = rpc.calls.length;
    expect((await chain.dealStreets(HAND, STREETS)).blockTime).toBe(BLOCK_TIMESTAMP);
    const methods = rpc.calls.slice(from).map((c) => c.method);
    expect(methods.slice(0, 4)).toEqual(["eth_sendRawTransaction", "eth_sendRawTransaction", "eth_sendRawTransaction", "eth_getTransactionReceipt"]);
    expect(rpc.raw.map((raw) => parseTransaction(raw).nonce ?? 0)).toEqual([0, 1, 2]);
  });

  it("stop at the first refusal: the river is never sent and every later call rejects", async () => {
    rpc = await new FakeRpc().start();
    const chain = await adapter(rpc);
    const answers = rpc.override;
    let sends = 0;
    rpc.override = (call) => (call.method === "eth_sendRawTransaction" && ++sends === 2 ? { error: { code: -32000, message: "txpool is full" } } : answers(call));
    await expect(chain.dealStreets(HAND, STREETS)).rejects.toThrow("dealStreet could not be sent");
    await expect(chain.settle(HAND, `0x${"22".repeat(32)}`)).rejects.toBeInstanceOf(HaltedError);
    expect(sends).toBe(2);
  });
});

describe("RPC calls per act", () => {
  it("counts one act from the simulation to the next turn's deadline", async () => {
    rpc = await new FakeRpc().start();
    const chain = await adapter(rpc);
    const call: ActCall = { kind: "act", handId: HAND, seq: 0, action: 2, amount: 0n, deadline: 2_000_000_000n, signature: `0x${"11".repeat(65)}` };
    const from = rpc.calls.length;
    expect(await chain.simulate(call)).toBeNull();
    const result = await chain.act(call);
    expect(result.applied).toBe(true);
    // The next turn's deadline comes from the receipt's block, so no status read follows (before: 9 calls on the first act, 6 later).
    expect(result.applied && result.blockTime).toBe(BLOCK_TIMESTAMP);
    expect(rpc.calls.slice(from).map((c) => c.method)).toEqual(["eth_call", "eth_sendRawTransaction", "eth_getTransactionReceipt", "eth_getBlockByNumber"]);
  });

  it("skips a rake sweep that would revert: a stale balance read cannot halt the table", async () => {
    rpc = await new FakeRpc().start();
    const chain = await adapter(rpc);
    const answers = rpc.override;
    const sweep = toFunctionSelector("sweepRake(uint32)");
    rpc.override = (call) =>
      call.method === "eth_call" && (call.params[0] as { data: Hex }).data.startsWith(sweep)
        ? { error: { code: 3, message: "execution reverted", data: encodeErrorResult({ abi: handLedgerAbi, errorName: "NothingToSweep" }) } }
        : answers(call);
    await chain.sweepAndClaim(1, { rake: true, fees: true });
    expect(rpc.raw.map((raw) => parseTransaction(raw).data?.slice(0, 10))).toEqual([toFunctionSelector("claimHandFees(uint32)")]);
    await chain.sweepAndClaim(1, { rake: true, fees: false });
    expect(rpc.raw).toHaveLength(1);
  });
});
