import { handLedgerAbi, playerVaultAbi, type TableServiceConfig } from "@telcoinpoker/shared";
import { encodeFunctionData, zeroAddress, type Hex } from "viem";
import type { Eip1193Provider } from "../wallet";

export const WRONG_TARGET_MESSAGE = "This table's contracts are not on the network your wallet is connected to. Nothing was sent.";

export const NO_CHAIN_ANSWER_MESSAGE = "Your wallet did not say which network it is on. Nothing was sent. Reload the page and try again.";
export const wrongChainMessage = (actual: number, expected: number): string =>
  `Your wallet is on network ${actual}, and this table is on network ${expected}. Nothing was sent. Switch the network in your wallet and try again.`;

/** Some wallets report the old network for a moment after they agreed to switch. */
const CHAIN_READS = 3;
const CHAIN_READ_GAP_MS = 200;

/** The wallet's chain id. Wallets answer with 0x-hex as the standard says, bare hex, or a number. Null when there is no usable answer. */
async function chainIdOf(provider: Eip1193Provider): Promise<number | null> {
  try {
    const answer: unknown = await provider.request({ method: "eth_chainId" });
    const id = typeof answer === "string" ? parseInt(answer, 16) : Number(answer ?? NaN);
    return Number.isSafeInteger(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * The last check before a wallet transaction. The wallet itself must say it is on the table's chain: a signature for that chain id is
 * worth nothing on another one. The contract it is about to call must have code there. A wallet's own node may not serve that question
 * (some phone wallets answer nothing, or "0x"), so then `reader`, the table's public endpoint, answers it. On a local fork the public
 * endpoint has no table contracts, so there the wallet's answer still decides. Returns null when it is safe to send.
 */
export async function targetProblem(
  provider: Eip1193Provider,
  expectedChainId: number | null,
  target: string,
  probes: ViewProbes = {},
  reader: Eip1193Provider | null = null,
): Promise<string | null> {
  if (expectedChainId === null) return WRONG_TARGET_MESSAGE;
  let chainId = await chainIdOf(provider);
  for (let reads = 1; chainId !== expectedChainId && reads < CHAIN_READS; reads++) {
    await new Promise((done) => setTimeout(done, CHAIN_READ_GAP_MS));
    chainId = await chainIdOf(provider);
  }
  if (chainId === null) return NO_CHAIN_ANSWER_MESSAGE;
  if (chainId !== expectedChainId) return wrongChainMessage(chainId, expectedChainId);
  if (await hasCode(provider, target, probes)) return null;
  return reader !== null && reader !== provider && (await hasCode(reader, target, probes)) ? null : WRONG_TARGET_MESSAGE;
}

/** Calldata of a cheap view of each table contract, by lowercase address. An address with no code answers a view with "0x". */
export type ViewProbes = Record<string, Hex>;

export function viewProbes(config: TableServiceConfig): ViewProbes {
  return {
    [config.contracts.handLedger.toLowerCase()]: encodeFunctionData({ abi: handLedgerAbi, functionName: "openHandOf", args: [1] }),
    [config.contracts.playerVault.toLowerCase()]: encodeFunctionData({ abi: playerVaultAbi, functionName: "lobbyBalance", args: [zeroAddress] }),
  };
}

/** Whether one node shows a contract at the address: by its code, or else by an answer to a view of it. Never throws. */
async function hasCode(node: Eip1193Provider, target: string, probes: ViewProbes): Promise<boolean> {
  const answers = async (method: string, params: unknown[]): Promise<boolean> => {
    try {
      const out: unknown = await node.request({ method, params });
      return typeof out === "string" && out.length > 2 && out !== "0x0";
    } catch {
      return false;
    }
  };
  if (await answers("eth_getCode", [target, "latest"])) return true;
  const data = probes[target.toLowerCase()];
  return data !== undefined && (await answers("eth_call", [{ to: target, data }, "latest"]));
}
