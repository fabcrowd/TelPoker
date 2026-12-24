// What the chain says about one player, and what the two contracts hold, for the dashboard. Reads only. The readers take the
// reading functions as arguments, so that they can be tested without a network.
import { playerVaultAbi } from "@telcoinpoker/shared";
import { createPublicClient, http, parseAbi, type Address, type Chain } from "viem";
import type { PlayerChainState } from "../context";

export interface PlayerChainReads {
  sessionKeyOf(owner: string): Promise<readonly [key: string, expiry: bigint]>;
  paused(): Promise<boolean>;
  /** The address of the compliance registry that PlayerVault reads. */
  registry(): Promise<string>;
  flagsOf(registry: string, owner: string): Promise<number>;
}

export interface SystemChipsReads {
  /** The address of the ledger. */
  tableVault(): Promise<string>;
  balance(address: string): Promise<bigint>;
}

/** As for the balances: the RPC is shared with the tables. */
const FRESH_MS = 20_000;
const HTTP_TIMEOUT_MS = 4_000;
const NOT_SET = /^0x0{40}$/;
const registryAbi = parseAbi(["function flagsOf(address who) view returns (uint8)"]);

/** For an address that a contract fixes once: asked until there is an answer, then never again. */
function once(read: () => Promise<string>): () => Promise<string> {
  let known: Promise<string> | null = null;
  return () =>
    (known ??= read().catch((error: unknown) => {
      known = null;
      throw error;
    }));
}

const orNull = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

/** A field that could not be read is null; the whole answer is null when nothing could be read. */
export function createPlayerChain(reads: PlayerChainReads): (address: string) => Promise<PlayerChainState | null> {
  const registry = once(() => reads.registry());
  return async (address) => {
    const [session, paused, flags] = await Promise.all([
      orNull(reads.sessionKeyOf(address)),
      orNull(reads.paused()),
      orNull(registry().then((at) => reads.flagsOf(at, address))),
    ]);
    if (session === null && paused === null && flags === null) return null;
    return { sessionKey: session?.[0] ?? null, sessionKeyExpiry: session === null ? null : Number(session[1]), flags, paused };
  };
}

export function createSystemChips(reads: SystemChipsReads, vault: string, now: () => number = Date.now): () => Promise<{ vault: bigint; ledger: bigint } | null> {
  const ledger = once(async () => {
    const address = await reads.tableVault();
    // The balance of the zero address is not the ledger's.
    if (NOT_SET.test(address)) throw new Error("the vault has no ledger");
    return address;
  });
  let known: { at: number; held: { vault: bigint; ledger: bigint } } | null = null;
  return async () => {
    if (known !== null && now() - known.at < FRESH_MS) return known.held;
    try {
      const [inVault, inLedger] = await Promise.all([reads.balance(vault), ledger().then((at) => reads.balance(at))]);
      known = { at: now(), held: { vault: inVault, ledger: inLedger } };
      return known.held;
    } catch {
      return null; // shown on the page as "could not be read"
    }
  };
}

export function chainReads(chain: Chain, rpcUrl: string, vault: Address): { player: PlayerChainReads; system: SystemChipsReads } {
  // Short and without a retry: a page about an outage must not wait for the chain.
  const client = createPublicClient({ chain, transport: http(rpcUrl, { batch: true, timeout: HTTP_TIMEOUT_MS, retryCount: 0 }) });
  const contract = { address: vault, abi: playerVaultAbi } as const;
  return {
    player: {
      sessionKeyOf: (owner) => client.readContract({ ...contract, functionName: "sessionKeyOf", args: [owner as Address] }),
      paused: () => client.readContract({ ...contract, functionName: "paused" }),
      registry: () => client.readContract({ ...contract, functionName: "registry" }),
      flagsOf: (registry, owner) => client.readContract({ address: registry as Address, abi: registryAbi, functionName: "flagsOf", args: [owner as Address] }),
    },
    system: {
      tableVault: () => client.readContract({ ...contract, functionName: "tableVault" }),
      balance: (address) => client.getBalance({ address: address as Address }),
    },
  };
}

export function connectChainState(chain: Chain, rpcUrl: string, vault: Address) {
  const reads = chainReads(chain, rpcUrl, vault);
  return { playerChain: createPlayerChain(reads.player), systemChips: createSystemChips(reads.system, vault) };
}
