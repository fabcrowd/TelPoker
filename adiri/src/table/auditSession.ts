import type { Address } from "viem";
import { burstOrderProblems } from "../funded.js";
import type { AuditInput, AuditSummary, ChainLog } from "./auditTypes.js";

// A resumed open table reads the whole history of its deployment, but the runner's own counts and the wallet
// deltas belong to this session only. These helpers cut the input at the block where this session began.

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const same = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();
const amountOf = (log: ChainLog): bigint => log.args.amount as bigint;

export interface VoidSplit {
  earlier: { handId: bigint; block: bigint; reason: number }[];
  later: bigint[];
}

/** Pure: voided hands before the session's first block are another session's business; later ones are this session's. */
export function splitVoids(logs: readonly ChainLog[], startBlock: bigint): VoidSplit {
  const split: VoidSplit = { earlier: [], later: [] };
  for (const log of logs) {
    if (log.name !== "HandVoided") continue;
    const handId = log.args.handId as bigint;
    if (log.blockNumber < startBlock) split.earlier.push({ handId, block: log.blockNumber, reason: Number(log.args.reason) });
    else split.later.push(handId);
  }
  return split;
}

/** One line for each hand voided in an earlier session, accepted (see toleratedVoids) or not. */
export function earlierVoidNotes(split: VoidSplit, tolerated: AuditSummary["toleratedVoids"]): string[] {
  return split.earlier.map((v) => {
    const accepted = tolerated.find((t) => t.handId === String(v.handId));
    const start = `hand ${v.handId} was voided in an earlier session (block ${v.block}, reason ${v.reason}`;
    if (accepted === undefined) return `${start}, NOT accepted)`;
    return accepted.judgedIn === undefined
      ? `${start}, accepted): outside owner ${accepted.outsideOwners.join(", ")} was dealt in and the hand had not started`
      : `${start}, accepted): already reported as a problem in ${accepted.judgedIn}`;
  });
}

/** Pure: an earlier void that toleratedVoids does not accept is a problem. */
export function earlierVoidProblems(split: VoidSplit, tolerated: AuditSummary["toleratedVoids"]): string[] {
  return split.earlier
    .filter((v) => !tolerated.some((t) => t.handId === String(v.handId)))
    .map((v) => `hand ${v.handId} was voided in an earlier session for reason ${v.reason}, which the void rule does not accept`);
}

/** Pure: the relayer nonces missing from the earlier sessions' transactions, which the nonce check skips. */
export function skippedRelayerNonces(input: AuditInput, startBlock: bigint): number[] {
  const nonces = input.txs.filter((t) => same(t.from, input.addresses.relayer) && t.blockNumber < startBlock).map((t) => t.nonce);
  if (nonces.length === 0) return [];
  const have = new Set(nonces);
  const missing: number[] = [];
  for (let n = 0; n <= Math.max(...nonces); n++) if (!have.has(n)) missing.push(n);
  return missing;
}

/**
 * One line that says what the nonce check skipped. The chain data of the audit holds only the transactions that emitted a
 * log of the table contracts, so the skipped nonces (a sweep-back outside the contracts) cannot be matched to a transaction here.
 */
export function skippedNonceNotes(input: AuditInput, startBlock: bigint): string[] {
  const missing = skippedRelayerNonces(input, startBlock);
  if (missing.length === 0) return [];
  return [`the nonce check skipped ${missing.length} gap${missing.length === 1 ? "" : "s"} in the earlier sessions' relayer nonces (${missing.join(", ")}): transactions outside the table contracts' logs, not verified here`];
}

/** The input restricted to this session: transactions and logs from its first block on. Checks of the runner's own counts and of the wallets use it. */
export function sessionSlice(input: AuditInput, startBlock: bigint): AuditInput {
  return { ...input, logs: input.logs.filter((l) => l.blockNumber >= startBlock), txs: input.txs.filter((t) => t.blockNumber >= startBlock) };
}

/**
 * The relayer's transactions: the earlier sessions' (found through the logs they emitted) must be in nonce order, with
 * gaps allowed for the transactions that emit no log (a sweep back); this session's must be consecutive and start at the
 * relayer's nonce when the session began.
 */
export function relayerSessionOrderProblems(input: AuditInput, startBlock: bigint, nonceAtStart: number): string[] {
  const own = input.txs.filter((t) => same(t.from, input.addresses.relayer));
  const earlier = own.filter((t) => t.blockNumber < startBlock);
  const current = own.filter((t) => t.blockNumber >= startBlock);
  const problems = burstOrderProblems(earlier).filter((p) => !p.endsWith("are not consecutive"));
  const firstEarlier = earlier.map((t) => t.nonce).sort((a, b) => a - b)[0];
  if (firstEarlier !== undefined && firstEarlier !== 0) problems.push(`the relayer's first nonce is ${firstEarlier}, a fresh key starts at 0`);
  const lastEarlier = earlier.map((t) => t.nonce).sort((a, b) => b - a)[0];
  if (lastEarlier !== undefined && lastEarlier >= nonceAtStart) problems.push(`an earlier relayer transaction has nonce ${lastEarlier}, but the relayer's nonce was ${nonceAtStart} when this session began`);
  problems.push(...burstOrderProblems(current));
  const firstCurrent = current.map((t) => t.nonce).sort((a, b) => a - b)[0];
  if (firstCurrent !== undefined && firstCurrent !== nonceAtStart) problems.push(`this session's first relayer nonce is ${firstCurrent}, expected ${nonceAtStart}`);
  return problems;
}

const OWNER_EVENTS = ["Deposited", "Withdrawn", "CreditedFromTable", "DebitedToTable", "BoughtIn", "LeaveRequested", "SeatPaid"];

/** Pure: every owner an event names, and every owner a hand opened with, must be one the identity check covers. */
export function ownerCoverageProblems(input: AuditInput): string[] {
  const covered = [...input.addresses.players, ...(input.addresses.outsiders ?? [])];
  const unknown = new Map<string, string>();
  const check = (owner: Address, where: string): void => {
    if (/^0x0{40}$/i.test(owner) || covered.some((a) => same(a, owner)) || unknown.has(owner.toLowerCase())) return;
    unknown.set(owner.toLowerCase(), where);
  };
  for (const log of input.logs) {
    if (OWNER_EVENTS.includes(log.name)) check(log.args.owner as Address, log.name);
    if (log.name === "HandOpened") for (const owner of (log.args.owners as Address[] | undefined) ?? []) check(owner, "HandOpened");
  }
  const a = input.addresses;
  const roleOf = (owner: string): string | null =>
    same(owner as Address, a.relayer) ? "the relayer" : same(owner as Address, a.operator) ? "the operator" : same(owner as Address, a.treasury) ? "the treasury" : null;
  return [...unknown.entries()].map(([owner, where]) => {
    const role = roleOf(owner);
    return role === null
      ? `owner ${owner} appears in ${where} but is not among the run's bots or the outside owners found in the Deposited events, so the identity check does not cover it`
      : `owner ${owner} appears in ${where} and is ${role}: an operator account must never hold a seat or a lobby balance`;
  });
}

/**
 * Over the whole history: what every owner put into the vault, minus what it took out, minus what it still holds in the
 * vault and at the table, is what it lost to the rake. Together they lose exactly the rake. Wallets do not enter, so TEL
 * moved between wallets or swept back between sessions cannot disturb it.
 */
export function contractIdentityProblems(input: AuditInput, totalRake: bigint): string[] {
  const problems: string[] = ownerCoverageProblems(input);
  const b = input.balances;
  const owners: { owner: Address; lobby: bigint | undefined; stack: bigint | undefined }[] = [
    ...input.addresses.players.map((owner, i) => ({ owner, lobby: b.lobbyAfter[i], stack: b.stackAfter[i] })),
    ...(input.addresses.outsiders ?? []).map((owner, i) => ({ owner, lobby: b.outsiderLobbyAfter?.[i], stack: b.outsiderStackAfter?.[i] })),
  ];
  let lost = 0n;
  for (const o of owners) {
    if (o.lobby === undefined || o.stack === undefined) {
      problems.push(`owner ${o.owner}: no final lobby balance or stack was read`);
      continue;
    }
    const deposits = sum(input.logs.filter((l) => l.name === "Deposited" && same(l.args.owner as Address, o.owner)).map(amountOf));
    const withdrawals = sum(input.logs.filter((l) => l.name === "Withdrawn" && same(l.args.owner as Address, o.owner)).map(amountOf));
    lost += deposits - withdrawals - o.lobby - o.stack;
  }
  if (lost !== totalRake) problems.push(`over the whole history the owners together lost ${lost} wei in the contracts, the rake plus fees of the settled hands is ${totalRake}`);
  return problems;
}
