// Test fixtures only: a fake wallet provider that answers the chain reads of the table page, and a table state.
import { handLedgerAbi, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { decodeFunctionData, encodeFunctionResult, type Address } from "viem";
import type { Eip1193Provider } from "../wallet";
import type { ChainContext } from "./chain";

export const LEDGER: Address = "0x00000000000000000000000000000000000000a1";
export const VAULT: Address = "0x00000000000000000000000000000000000000b2";

export const CONFIG: TableServiceConfig = {
  chainId: 2017,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: VAULT, handLedger: LEDGER },
  tables: [],
  wsUrl: "ws://localhost:4000/ws",
  explorerUrl: "https://explorer.example",
};

export function fakeProvider(chain: { openHand: bigint; phase: number }): Eip1193Provider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async request({ method, params }) {
      calls.push(method);
      if (method !== "eth_call") throw new Error(`unexpected ${method}`);
      const data = (params?.[0] as { data: `0x${string}` }).data;
      const decoded = decodeFunctionData({ abi: handLedgerAbi, data });
      if (decoded.functionName === "openHandOf") {
        return encodeFunctionResult({ abi: handLedgerAbi, functionName: "openHandOf", result: chain.openHand });
      }
      if (decoded.functionName === "handView") {
        // Like the contract, a hand that was never opened has phase 0 and table 0.
        const known = decoded.args[0] === chain.openHand;
        return encodeFunctionResult({
          abi: handLedgerAbi,
          functionName: "handView",
          result: [known ? chain.phase : 0, known ? 1 : 0, 255, 0n, 0, [], [], 0, 0],
        });
      }
      throw new Error(`unexpected call ${decoded.functionName}`);
    },
  };
}

export const chainOf = (provider: Eip1193Provider): ChainContext => ({ provider, reader: provider, config: CONFIG });

export function tableState(overrides: Partial<PublicTableState> = {}): PublicTableState {
  return {
    table: 1,
    status: "running",
    houseBots: 0,
    haltReason: null,
    rules: { smallBlind: "1000000000000000000", bigBlind: "2000000000000000000", minBuyIn: "40000000000000000000", maxBuyIn: "200000000000000000000", maxSeats: 3, rakeBps: 0, rakeCap: "0", actionSeconds: 30 },
    seats: [
      { seat: 0, username: "alice", country: "NL", stack: "100000000000000000000", leaving: false, inHand: true, folded: false, allIn: false, streetBet: "0", committed: "1000000000000000000", bot: false },
      { seat: 1, username: "bob", country: "US", stack: "90000000000000000000", leaving: false, inHand: true, folded: false, allIn: false, streetBet: "0", committed: "2000000000000000000", bot: false },
    ],
    pending: [],
    hand: null,
    lastResult: null,
    handsPlayed: 0,
    ...overrides,
  };
}
