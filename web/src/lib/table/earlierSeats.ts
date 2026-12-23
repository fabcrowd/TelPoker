// The owner's seats at the tables of an earlier deployment: found from its PlayerVault, with reads only.
import { handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { decodeFunctionResult, encodeFunctionData, zeroAddress, type Address } from "viem";
import type { Eip1193Provider } from "../wallet";
import { ethCall, openHandOf, seatOfOwner, type ChainContext } from "./chain";

/** A deployment has a handful of tables; this only bounds the reads if a vault points at something unexpected. */
export const MAX_EARLIER_TABLES = 16;

export interface EarlierSeat {
  vault: Address;
  ledger: Address;
  table: number;
  stack: bigint;
  leaving: boolean;
  handOpen: boolean;
}

/**
 * The chain helpers and call builders, pointed at an earlier ledger. They use the reader and the ledger's address and nothing else of a
 * context, so the rest is left out: nothing is ever read from or signed with the current deployment by way of this one.
 */
export function ledgerContext(reader: Eip1193Provider, ledger: Address, owner: Address): ChainContext {
  return { provider: reader, reader, owner, config: { contracts: { handLedger: ledger } } } as unknown as ChainContext;
}

async function seatAt(at: ChainContext, vault: Address, table: number, owner: Address): Promise<EarlierSeat | null> {
  const seat = await seatOfOwner(at, table, owner);
  if (seat === null) return null;
  const ledger = at.config.contracts.handLedger;
  const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "seatOf", args: [table, seat] });
  const [out, handId] = await Promise.all([ethCall(at.reader, ledger, data), openHandOf(at, table)]);
  const [, stack, leaving] = decodeFunctionResult({ abi: handLedgerAbi, functionName: "seatOf", data: out });
  return { vault, ledger, table, stack, leaving, handOpen: handId !== 0n };
}

/** The owner's seats at the tables behind `vault`. A read that fails leaves its seat out until the next reading; it never throws. */
export async function earlierSeatsAt(reader: Eip1193Provider, vault: Address, owner: Address): Promise<EarlierSeat[]> {
  try {
    const tableVault = encodeFunctionData({ abi: playerVaultAbi, functionName: "tableVault" });
    const ledger = decodeFunctionResult({ abi: playerVaultAbi, functionName: "tableVault", data: await ethCall(reader, vault, tableVault) });
    if (ledger === zeroAddress) return [];
    const at = ledgerContext(reader, ledger, owner);
    const counted = await ethCall(reader, ledger, encodeFunctionData({ abi: handLedgerAbi, functionName: "tableCount" }));
    const count = Math.min(Number(decodeFunctionResult({ abi: handLedgerAbi, functionName: "tableCount", data: counted })), MAX_EARLIER_TABLES);
    const seats = await Promise.all(Array.from({ length: count }, (_, i) => seatAt(at, vault, i + 1, owner).catch(() => null)));
    return seats.filter((s) => s !== null);
  } catch {
    return [];
  }
}
