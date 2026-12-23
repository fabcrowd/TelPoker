import { getAbiItem, toFunctionSelector, type Hex } from "viem";
import { handLedgerAbi } from "./handLedger.js";

/**
 * Whether a deployed HandLedger can change its blinds; the ones from before 2026-12-23 cannot. Read from the contract's code,
 * which never changes: a failed call would not tell, because a node's own error can look like a revert.
 */
export function canChangeBlinds(code: Hex | undefined): boolean {
  if (code === undefined || code === "0x") throw new Error("no HandLedger code at the address");
  return code.toLowerCase().includes(toFunctionSelector(getAbiItem({ abi: handLedgerAbi, name: "blindLevelOf" })).slice(2));
}
