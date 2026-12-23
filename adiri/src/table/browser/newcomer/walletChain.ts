import { isHex, hexToNumber } from "viem";

/** MetaMask's code for a switch to a chain it does not know. */
export const UNKNOWN_CHAIN_CODE = 4902;

const chainOf = (params: unknown): number => {
  const id = (params as { chainId?: unknown } | undefined)?.chainId;
  if (typeof id !== "string" || !isHex(id)) throw Object.assign(new Error("the request names no chain id"), { code: -32602 });
  return hexToNumber(id);
};

/**
 * The chains a newcomer's wallet knows, the way MetaMask keeps them: it starts on another chain, refuses a switch to a
 * chain it does not know, and knows one after `wallet_addEthereumChain`, which also makes it current.
 */
export class WalletChains {
  /** The parameters of every add request, as the page sent them. */
  readonly added: unknown[] = [];
  private readonly known: Set<number>;

  constructor(private current: number) {
    this.known = new Set([current]);
  }

  get chainId(): number {
    return this.current;
  }

  /** Answers `wallet_switchEthereumChain` or `wallet_addEthereumChain`; both answer null. */
  handle(method: string, params: unknown): null {
    const id = chainOf(params);
    if (method === "wallet_addEthereumChain") {
      this.added.push(params);
      this.known.add(id);
    } else if (!this.known.has(id)) {
      throw Object.assign(new Error("Unrecognized chain ID. Try adding the chain first."), { code: UNKNOWN_CHAIN_CODE });
    }
    this.current = id;
    return null;
  }
}
