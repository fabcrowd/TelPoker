import type { Address } from "viem";
import type { AuditInput, AuditSummary, ChainLog, ChainTx } from "./auditTypes.js";

const same = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();

/** The calls a revert is tolerated of, with the custom errors (HandLedger, TableVault, PlayerVault) that a race can cause. */
const EXPECTED_ERRORS: Readonly<Record<string, readonly string[]>> = {
  timeout: ["TooEarly", "BadPhase"],
  voidHand: ["NotVoidable"],
  // A player's own leave or key change, a key's expiry, or a pause can land between the simulation and the inclusion.
  openHand: ["NotEnoughPlayers", "PausedError"],
  buyIn: ["SeatTaken", "AlreadySeated", "InsufficientBalance", "BadSigner", "Expired", "NonceAlreadyUsed"],
  requestLeave: ["NotSeated", "AlreadyLeaving", "BadSigner", "Expired", "NonceAlreadyUsed"],
};

export const REASON_NOT_CHECKED = "reason not checked";

/** Whether a revert of this function can be tolerated at all, so its reason is worth asking for. */
export const isRevertTolerableOf = (fn: string): boolean => EXPECTED_ERRORS[fn] !== undefined;

/**
 * A reverted call of the relayer to the ledger that the server is built to survive. `timeout` and `voidHand` are retried when
 * the chain says it is too early; a player can make a relayed `buyIn` or `requestLeave` revert from its own wallet between
 * the simulation and the inclusion, and an `openHand` the same way (the server then opens no hand). This looks only at the kind of call: revertProblem says whether this one is accepted.
 * Every other reverted transaction is a problem.
 */
export function isSurvivableRevert(tx: ChainTx, addresses: Pick<AuditInput["addresses"], "relayer" | "ledger">): boolean {
  return tx.status === "reverted" && isRevertTolerableOf(tx.fn) && same(tx.from, addresses.relayer) && tx.to !== null && same(tx.to, addresses.ledger);
}

const isBefore = (l: ChainLog, t: ChainTx): boolean => l.blockNumber < t.blockNumber || (l.blockNumber === t.blockNumber && l.transactionIndex < t.transactionIndex);
const ownerIs = (l: ChainLog, player: Address): boolean => typeof l.args.owner === "string" && same(l.args.owner as Address, player);

/** The owner in each seat after these logs (in chain order). */
function seatOwners(logs: readonly ChainLog[]): Map<number, Address> {
  const owners = new Map<number, Address>();
  for (const log of logs) {
    if (log.name === "BoughtIn") owners.set(log.args.seat as number, log.args.owner as Address);
    else if (log.name === "SeatPaid") owners.delete(log.args.seat as number);
  }
  return owners;
}

const holdsSeat = (logs: readonly ChainLog[], player: Address): boolean => [...seatOwners(logs).values()].some((o) => same(o, player));

const LOBBY_SIGN: Readonly<Record<string, bigint>> = { Deposited: 1n, SeatPaid: 1n, Withdrawn: -1n, BoughtIn: -1n };

/** The logs alone show why a buy-in was refused, or that the player got its seat later: no replay is needed. */
function buyInExplained(tx: ChainTx, player: Address, logs: readonly ChainLog[]): boolean {
  const before = logs.filter((l) => isBefore(l, tx));
  if (logs.some((l) => l.name === "BoughtIn" && ownerIs(l, player) && !isBefore(l, tx))) return true;
  if (holdsSeat(before, player) || (tx.relayed?.seat !== undefined && seatOwners(before).has(tx.relayed.seat))) return true;
  const lobby = before.filter((l) => ownerIs(l, player)).reduce((sum, l) => sum + (LOBBY_SIGN[l.name] ?? 0n) * ((l.args.amount as bigint | undefined) ?? 0n), 0n);
  return tx.relayed?.amount !== undefined && lobby < tx.relayed.amount;
}

/** Why a survivable revert is not accepted, or null. `input.logs` are in chain order. */
export function revertProblem(tx: ChainTx, input: Pick<AuditInput, "logs">): string | null {
  const name = `transaction ${tx.hash} (${tx.fn})`;
  if (tx.gasUsed >= tx.gasLimit) return `${name} ran out of gas: it used its whole limit of ${tx.gasLimit}`;
  if (tx.revertReason !== undefined && !(EXPECTED_ERRORS[tx.fn] ?? []).includes(tx.revertReason)) return `${name} reverted for a reason the server is not built to survive: ${tx.revertReason}`;
  if (tx.fn !== "buyIn" && tx.fn !== "requestLeave") return null;
  const player = tx.relayed?.player;
  if (player === undefined) return `${name} reverted, and its calldata names no player`;
  if (tx.fn === "requestLeave") return holdsSeat(input.logs, player) ? `${name} reverted, and its player ${player} still holds a seat at the end` : null;
  return tx.revertReason !== undefined || buyInExplained(tx, player, input.logs) ? null : `${name} reverted, its reason could not be checked and the logs do not explain it`;
}

/** The accepted reverted transactions with the reason the chain gave, for the summary and the results file. */
export function toleratedReverts(input: AuditInput): AuditSummary["toleratedReverts"] {
  return input.txs
    .filter((t) => isSurvivableRevert(t, input.addresses) && revertProblem(t, input) === null)
    .map((t) => ({ hash: t.hash, fn: t.fn, reason: t.revertReason ?? REASON_NOT_CHECKED }));
}
