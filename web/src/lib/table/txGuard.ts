import { handLedgerAbi, playerVaultAbi, type TableServiceConfig } from "@telcoinpoker/shared";
import { encodeFunctionData, zeroAddress, type Hex } from "viem";
import type { Eip1193Provider } from "../wallet";

export const WRONG_TARGET_MESSAGE = "This table's contracts are not on the network your wallet is connected to. Nothing was sent.";

/**
 * The last check before a wallet transaction, asked of the wallet's own provider: the wallet is on the table's chain, and
 * the contract it is about to call has code there. A wallet on another chain, or a table whose contracts live on a
 * different chain, would otherwise send TEL to an address with nothing behind it. Returns null when it is safe to send.
 */
export async function targetProblem(
  provider: Eip1193Provider,
  expectedChainId: number | null,
  target: string,
  probes: ViewProbes = {},
): Promise<string | null> {
  if (expectedChainId === null) return WRONG_TARGET_MESSAGE;
  try {
    const chainId = Number(BigInt((await provider.request({ method: "eth_chainId" })) as string));
    if (chainId !== expectedChainId) return WRONG_TARGET_MESSAGE;
    return (await hasCode(provider, target, probes)) ? null : WRONG_TARGET_MESSAGE;
  } catch {
    return WRONG_TARGET_MESSAGE;
  }
}

/** Calldata of a cheap view of each table contract, by lowercase address. An address with no code answers a view with "0x". */
export type ViewProbes = Record<string, Hex>;

export function viewProbes(config: TableServiceConfig): ViewProbes {
  return {
    [config.contracts.handLedger.toLowerCase()]: encodeFunctionData({ abi: handLedgerAbi, functionName: "openHandOf", args: [1] }),
    [config.contracts.playerVault.toLowerCase()]: encodeFunctionData({ abi: playerVaultAbi, functionName: "lobbyBalance", args: [zeroAddress] }),
  };
}

/** eth_getCode through the wallet; a wallet that does not serve it is asked a view of the contract instead. */
async function hasCode(provider: Eip1193Provider, target: string, probes: ViewProbes): Promise<boolean> {
  try {
    const code = (await provider.request({ method: "eth_getCode", params: [target, "latest"] })) as string | null;
    return typeof code === "string" && code.length > 2 && code !== "0x0";
  } catch (cause) {
    const data = probes[target.toLowerCase()];
    if (data === undefined) throw cause;
    const out = (await provider.request({ method: "eth_call", params: [{ to: target, data }, "latest"] })) as string | null;
    return typeof out === "string" && out.length > 2;
  }
}
