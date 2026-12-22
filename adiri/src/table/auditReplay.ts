import { BaseError, decodeErrorResult, ExecutionRevertedError, type Abi, type Address, type Hex, type PublicClient } from "viem";

const SELECTOR_CHARS = 10;

/** The revert data somewhere in viem's chain of causes, "0x" when the node said "reverted" without data, undefined when it said something else. */
function revertData(error: BaseError): Hex | undefined {
  let data: Hex | undefined;
  error.walk((e) => {
    const value = (e as { data?: unknown }).data;
    const hex = typeof value === "string" ? value : (value as { data?: unknown } | null | undefined)?.data;
    if (typeof hex === "string" && /^0x[0-9a-fA-F]*$/.test(hex)) data = hex as Hex;
    return data !== undefined;
  });
  return data ?? (error.walk((e) => e instanceof ExecutionRevertedError) instanceof ExecutionRevertedError ? "0x" : undefined);
}

/**
 * Why a reverted transaction reverted: the same call, with the same sender and gas limit, replayed with eth_call at its block.
 * Returns the custom error's name, or a short text for a revert that has none. Undefined when the node cannot replay it.
 * The node replays on the state after that block, so a later transaction of the same block can change the answer.
 */
export async function replayRevert(client: PublicClient, abi: Abi, call: { from: Address; to: Address; data: Hex; gas: bigint; blockNumber: bigint }): Promise<string | undefined> {
  try {
    await client.call({ account: call.from, to: call.to, data: call.data, gas: call.gas, blockNumber: call.blockNumber });
    return "no revert";
  } catch (error) {
    if (!(error instanceof BaseError)) return undefined;
    if (/out ?of ?gas/i.test(error.message)) return "out of gas";
    const data = revertData(error);
    if (data === undefined) return undefined;
    if (data.length < SELECTOR_CHARS) return "reverted without a reason";
    try {
      return decodeErrorResult({ abi, data }).errorName;
    } catch {
      return `unknown error ${data.slice(0, SELECTOR_CHARS)}`;
    }
  }
}
