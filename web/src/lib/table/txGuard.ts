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

/** A wallet that never answers a question counts as one that cannot answer it. */
const ANSWER_WAIT_MS = 4000;

async function ask(node: Eip1193Provider, method: string, params?: unknown[]): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No answer to ${method}.`)), ANSWER_WAIT_MS);
    });
    return await Promise.race([node.request({ method, ...(params ? { params } : {}) }), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The wallet's chain id. Wallets answer with 0x-hex as the standard says, bare hex, or a number. Null when there is no usable answer. */
async function chainIdOf(provider: Eip1193Provider): Promise<number | null> {
  try {
    const answer: unknown = await ask(provider, "eth_chainId");
    const id = typeof answer === "string" ? parseInt(answer, 16) : Number(answer ?? NaN);
    return Number.isSafeInteger(id) ? id : null;
  } catch {
    return null;
  }
}

/** How the wallet's own balance answer compares with a call that the public endpoint shows the account can pay for. */
export type WalletBalanceRead = "enough" | "lower" | "none";

export interface BalancesSeen {
  /** The public endpoint's balance when it covers the call and its fee; null when it does not, or cannot be read. */
  shown: bigint | null;
  wallet: WalletBalanceRead;
}

async function balanceOf(node: Eip1193Provider, account: string): Promise<bigint | null> {
  try {
    const answer: unknown = await ask(node, "eth_getBalance", [account, "latest"]);
    return typeof answer === "string" && /^0x[0-9a-f]+$/i.test(answer) ? BigInt(answer) : null;
  } catch {
    return null;
  }
}

/** Asks the wallet and the public endpoint for the account's balance at the same time. Never throws. */
export async function balancesSeen(wallet: Eip1193Provider, reader: Eip1193Provider, account: string, need: bigint): Promise<BalancesSeen> {
  const own = balanceOf(wallet, account);
  const shown = await balanceOf(reader, account);
  if (shown === null || shown < need) return { shown: null, wallet: "none" };
  const answer = await own;
  return { shown, wallet: answer === null ? "none" : answer < need ? "lower" : "enough" };
}

/**
 * The last check before a wallet transaction. The wallet itself must say it is on the table's chain: a signature for that chain id is
 * worth nothing on another one. The contract it is about to call must have code there. A wallet's own node may not serve that question
 * (some phone wallets answer nothing, or "0x"), so then `reader`, the table's public endpoint, answers it. On a local fork the public
 * endpoint has no table contracts, so there the wallet's answer still decides. Returns null when it is safe to send.
 *
 * A wallet on the right chain that cannot show a contract the public endpoint shows has a connection that does not answer, and would
 * fail to price the transaction too. `repair` runs then, before the wallet is asked for its chain id the last time.
 * It also runs, still once, when `walletShort` says the wallet's balance answer does not cover a call the public endpoint shows it can.
 */
export async function targetProblem(
  provider: Eip1193Provider,
  expectedChainId: number | null,
  target: string,
  probes: ViewProbes = {},
  reader: Eip1193Provider | null = null,
  repair: (() => Promise<void>) | null = null,
  walletShort: (() => Promise<boolean>) | null = null,
): Promise<string | null> {
  if (expectedChainId === null) return WRONG_TARGET_MESSAGE;
  const wrongChain = await chainProblem(provider, expectedChainId);
  if (wrongChain !== null) return wrongChain;
  // Asked only now: a wallet still settling a switch could answer with another chain's balance.
  const short = walletShort?.();
  if (await hasCode(provider, target, probes)) {
    if (!(await short)) return null;
  } else if (reader === null || reader === provider || !(await hasCode(reader, target, probes))) return WRONG_TARGET_MESSAGE;
  if (repair !== null) await repair().catch(() => undefined);
  // The public endpoint says nothing about the wallet, which may have changed network during these reads: ask it once more.
  return chainProblem(provider, expectedChainId);
}

/** Null when the wallet says it is on the expected chain, within a few reads; otherwise what to tell the player. */
async function chainProblem(provider: Eip1193Provider, expectedChainId: number): Promise<string | null> {
  let chainId = await chainIdOf(provider);
  for (let reads = 1; chainId !== expectedChainId && reads < CHAIN_READS; reads++) {
    await new Promise((done) => setTimeout(done, CHAIN_READ_GAP_MS));
    chainId = await chainIdOf(provider);
  }
  if (chainId === null) return NO_CHAIN_ANSWER_MESSAGE;
  return chainId === expectedChainId ? null : wrongChainMessage(chainId, expectedChainId);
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
      const out: unknown = await ask(node, method, params);
      return typeof out === "string" && out.length > 2 && out !== "0x0";
    } catch {
      return false;
    }
  };
  if (await answers("eth_getCode", [target, "latest"])) return true;
  const data = probes[target.toLowerCase()];
  return data !== undefined && (await answers("eth_call", [{ to: target, data }, "latest"]));
}
