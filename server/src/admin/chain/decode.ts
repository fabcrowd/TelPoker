// A raw log of one of the room's three contracts as the row the dashboard keeps of it, and the kind of a transaction.
// Pure. The row takes named fields only, so that a seed, a commitment, a card, a key or a payout list, which the chain
// publishes, has nowhere to go (PLAN 3.13).
import { complianceRegistryAbi, handLedgerAbi, playerVaultAbi } from "@telcoinpoker/shared";
import { decodeEventLog, type Abi, type Hex } from "viem";

export type ContractName = "vault" | "ledger" | "registry";

export interface DecodedLog {
  contract: ContractName;
  event: string;
  tableId: number | null;
  handId: bigint | null;
  /** The owner a `owner` or `who` argument names, in lower case. */
  player: string | null;
  seat: number | null;
  /** Wei. */
  amount: bigint | null;
  /** HandOpened only: the owners dealt in, in lower case. */
  owners?: string[];
}

export type TxKind =
  | "open" | "start" | "blind" | "deal" | "action" | "settle" | "void" | "buy-in" | "leave" | "deposit" | "withdrawal" | "session-key" | "rake-sweep"
  | "fee-claim" | "operator" | "other";

const ABIS: Record<ContractName, Abi> = { ledger: handLedgerAbi as Abi, vault: playerVaultAbi as Abi, registry: complianceRegistryAbi as Abi };

/** The argument that is an event's amount. */
const AMOUNT: Record<string, string> = {
  BlindPosted: "amount", Acted: "moved", HandSettled: "rake", BoughtIn: "amount", SeatPaid: "amount", RakeSwept: "amount", HandFeesClaimed: "amount",
  Deposited: "amount", Withdrawn: "amount", DebitedToTable: "amount", CreditedFromTable: "amount",
};

/** Null when the log is not an event of this contract's ABI. */
export function decodeLog(contract: ContractName, log: { topics: readonly Hex[]; data: Hex }): DecodedLog | null {
  let eventName: string;
  let args: Record<string, unknown>;
  try {
    const got = decodeEventLog({ abi: ABIS[contract], topics: log.topics as [Hex, ...Hex[]], data: log.data }) as unknown as { eventName: string; args?: Record<string, unknown> };
    eventName = got.eventName;
    args = got.args ?? {};
  } catch {
    return null;
  }
  const num = (name: string): number | null => (args[name] === undefined ? null : Number(args[name]));
  const big = (name: string): bigint | null => (args[name] === undefined ? null : BigInt(args[name] as bigint | number));
  const who = (args.owner ?? args.who) as string | undefined;
  const perSeat = big("feePerSeat");
  const named = AMOUNT[eventName];
  const row: DecodedLog = {
    contract,
    event: eventName,
    tableId: num("table"),
    handId: big("handId"),
    player: who?.toLowerCase() ?? null,
    seat: num("seat"),
    // The two hand-fee events carry the fee of one seat and the number of seats.
    amount: perSeat !== null ? perSeat * BigInt(num("seats") ?? 0) : named === undefined ? null : big(named),
  };
  if (eventName === "HandOpened") row.owners = (args.owners as string[]).map((o) => o.toLowerCase());
  return row;
}

const KINDS: Record<string, TxKind> = {
  HandOpened: "open", HandStarted: "start", HandFeeCharged: "start", BlindPosted: "blind", StreetDealt: "deal", Acted: "action", HandSettled: "settle",
  HandVoided: "void", HandFeeRefunded: "void", BoughtIn: "buy-in", DebitedToTable: "buy-in", LeaveRequested: "leave", SeatPaid: "leave",
  CreditedFromTable: "leave", Deposited: "deposit", Withdrawn: "withdrawal", SessionKeyAuthorized: "session-key", SessionKeyRevoked: "session-key",
  RakeSwept: "rake-sweep", HandFeesClaimed: "fee-claim", TableCreated: "operator", BlindsChanged: "operator", FlagsSet: "operator",
  Paused: "operator", Unpaused: "operator", TableVaultSet: "operator", NonceCancelled: "other",
};

/** The kind of a transaction's first event. NonceUsed decides nothing: a relayed buy-in or leave emits it before its own event. */
export function kindOfTx(events: readonly { event: string; logIndex: number }[]): TxKind {
  for (const { event } of [...events].sort((a, b) => a.logIndex - b.logIndex)) {
    const kind = KINDS[event];
    if (kind !== undefined) return kind;
  }
  return "other";
}
