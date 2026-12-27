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
  /** Null when it could not be read. */
  handOpen: boolean | null;
  /** Set on a row kept from an earlier reading because the last one failed. */
  stale?: boolean;
}

export interface SeatScan {
  vault: Address;
  seats: EarlierSeat[];
  /** The tables whose seat could not be read, or "all" when the tables could not be listed. A failed read says nothing about a seat. */
  unread: number[] | "all";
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
  // The open hand is extra: without it the seat still shows, with its leave request.
  const [out, handId] = await Promise.all([ethCall(at.reader, ledger, data), openHandOf(at, table).catch(() => null)]);
  const [, stack, leaving] = decodeFunctionResult({ abi: handLedgerAbi, functionName: "seatOf", data: out });
  return { vault, ledger, table, stack, leaving, handOpen: handId === null ? null : handId !== 0n };
}

/** The owner's seats at the tables behind `vault`, and which of them could not be read. It never throws. */
export async function earlierSeatsAt(reader: Eip1193Provider, vault: Address, owner: Address): Promise<SeatScan> {
  try {
    const tableVault = encodeFunctionData({ abi: playerVaultAbi, functionName: "tableVault" });
    const ledger = decodeFunctionResult({ abi: playerVaultAbi, functionName: "tableVault", data: await ethCall(reader, vault, tableVault) });
    if (ledger === zeroAddress) return { vault, seats: [], unread: [] };
    const at = ledgerContext(reader, ledger, owner);
    const counted = await ethCall(reader, ledger, encodeFunctionData({ abi: handLedgerAbi, functionName: "tableCount" }));
    const count = Math.min(Number(decodeFunctionResult({ abi: handLedgerAbi, functionName: "tableCount", data: counted })), MAX_EARLIER_TABLES);
    const unread: number[] = [];
    const seats = await Promise.all(
      Array.from({ length: count }, (_, i) =>
        seatAt(at, vault, i + 1, owner).catch(() => {
          unread.push(i + 1);
          return null;
        }),
      ),
    );
    return { vault, seats: seats.filter((s) => s !== null), unread };
  } catch {
    return { vault, seats: [], unread: "all" };
  }
}

/** The owner's seat at one table of a ledger still in use: a table that another one has replaced. It never throws. */
export async function replacedSeatAt(reader: Eip1193Provider, vault: Address, ledger: Address, table: number, owner: Address): Promise<SeatScan> {
  try {
    const seat = await seatAt(ledgerContext(reader, ledger, owner), vault, table, owner);
    return { vault, seats: seat === null ? [] : [seat], unread: [] };
  } catch {
    return { vault, seats: [], unread: [table] };
  }
}

/** The seats to show after a scan: what it read, and the last known row of whatever it could not read. */
export function keepUnread(scan: SeatScan, known: readonly EarlierSeat[]): EarlierSeat[] {
  const { unread } = scan;
  const kept = known.filter((s) => s.vault === scan.vault && (unread === "all" || unread.includes(s.table))).map((s) => ({ ...s, stale: true }));
  return [...scan.seats, ...kept].sort((a, b) => a.table - b.table);
}
