import type { Address, Hex } from "viem";
import { burstOrderProblems, feePaid, seqOrderProblems } from "../funded.js";
import { heldFeesAt } from "./auditFees.js";
import { isSurvivableRevert, revertProblem } from "./auditReverts.js";
import type { AuditInput, AuditSummary, ChainLog, ChainTx } from "./auditTypes.js";

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const same = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();
const amountOf = (log: ChainLog): bigint => log.args.amount as bigint;

/** Function names whose transactions always emit a log the audit reads; only these are counted against the runner. */
export const COUNTED_KINDS = ["openHand", "startHand", "postBlind", "dealStreet", "act", "timeout", "settle", "buyIn", "requestLeave", "requestLeaveDirect", "sweepRake", "claimHandFees", "deposit", "depositAndAuthorize", "sponsorDeposit", "withdraw"] as const;

/**
 * Relayer `act` transactions that succeeded without a log, each with the earlier Acted event that had taken its turn and who
 * took it: a timeout, the player's own transaction, or the relayer (also when the transaction is not in the data, so its sender is unknown).
 */
function overtakenActs(input: Pick<AuditInput, "txs" | "logs" | "addresses">): { hash: Hex; handId: string; seq: number; takenBy: ChainLog; by: "timeout" | "player" | "relayer" }[] {
  const emitting = new Set(input.logs.map((l) => l.txHash));
  const takerOf = (l: ChainLog): "timeout" | "player" | "relayer" => {
    if (l.args.timedOut === true) return "timeout";
    const sender = input.txs.find((t) => t.hash === l.txHash)?.from;
    return sender === undefined || same(sender, input.addresses.relayer) ? "relayer" : "player";
  };
  const before = (l: ChainLog, t: ChainTx): boolean => l.blockNumber < t.blockNumber || (l.blockNumber === t.blockNumber && l.transactionIndex < t.transactionIndex);
  return input.txs.flatMap((t) => {
    const { act } = t;
    if (act === undefined || t.fn !== "act" || t.status !== "success" || emitting.has(t.hash)) return [];
    if (!same(t.from, input.addresses.relayer) || t.to === null || !same(t.to, input.addresses.ledger)) return [];
    const takenBy = input.logs.find((l) => l.name === "Acted" && l.args.handId === act.handId && l.args.seq === act.seq && before(l, t));
    return takenBy === undefined ? [] : [{ hash: t.hash, handId: String(act.handId), seq: act.seq, takenBy, by: takerOf(takenBy) }];
  });
}

/**
 * Relayer `act` transactions that succeeded and changed nothing. `HandLedger.act` returns false, without a log, when its seq
 * is not the next one: a player's action that a timeout, or the player's own `actDirect`, overtook on its way to a block. It
 * counts as late only when the logs show that an earlier timeout, or an earlier transaction the relayer did not send, took
 * that very turn; any other act without an Acted event stays a problem.
 */
export function lateActs(input: Pick<AuditInput, "txs" | "logs" | "addresses">): AuditSummary["lateActs"] {
  return overtakenActs(input).flatMap(({ hash, handId, seq, by }) => (by === "relayer" ? [] : [{ hash, handId, seq, by }]));
}

/** An act without a log whose turn an ordinary action of the relayer had taken: the relayer sent the same turn twice. */
export function duplicateActProblems(input: AuditInput): string[] {
  return overtakenActs(input)
    .filter((a) => a.by === "relayer")
    .map((a) => `duplicate act: ${a.hash} repeats hand ${a.handId} seq ${a.seq}, which the action in ${a.takenBy.txHash} had taken`);
}

/** Every receipt succeeded (but see auditReverts.ts) and paid a fee above zero; the chain is the expected one. */
export function receiptProblems(input: AuditInput): string[] {
  const problems: string[] = [];
  if (input.chainId !== input.expectedChainId) problems.push(`the RPC reports chain ${input.chainId}, expected ${input.expectedChainId}`);
  for (const tx of input.txs) {
    if (isSurvivableRevert(tx, input.addresses)) {
      const problem = revertProblem(tx, input);
      if (problem !== null) problems.push(problem);
    } else if (tx.status !== "success") problems.push(`transaction ${tx.hash} (${tx.fn}) did not succeed`);
    if (feePaid(tx) <= 0n) problems.push(`transaction ${tx.hash} (${tx.fn}) paid a fee of ${feePaid(tx)}: gasUsed ${tx.gasUsed} x effectiveGasPrice ${tx.effectiveGasPrice}`);
  }
  return problems;
}

/** The relayer's transactions are in nonce order, and block and index rise with the nonce, so chain order is game order. */
export function relayerOrderProblems(input: AuditInput): string[] {
  const own = input.txs.filter((t) => same(t.from, input.addresses.relayer));
  const problems = burstOrderProblems(own);
  const nonces = own.map((t) => t.nonce).sort((a, b) => a - b);
  if (nonces.length > 0 && nonces[0] !== 0) problems.push(`the relayer's first nonce is ${String(nonces[0])}, a fresh key starts at 0`);
  return problems;
}

/** Acted seq values are 0, 1, 2, ... per hand, in log order. */
export function seqProblems(logs: readonly ChainLog[]): string[] {
  const bySeats = new Map<bigint, number[]>();
  for (const log of logs) {
    if (log.name !== "Acted") continue;
    const id = log.args.handId as bigint;
    bySeats.set(id, [...(bySeats.get(id) ?? []), log.args.seq as number]);
  }
  return [...bySeats].flatMap(([id, seqs]) => seqOrderProblems(seqs).map((p) => `hand ${id}: ${p}`));
}

/** Quiescent snapshots: ledger balance = seat stacks + unswept rake; vault balance = lobby balances. */
export function snapshotProblems(input: AuditInput): string[] {
  const problems: string[] = [];
  for (const s of input.snapshots) {
    const held = heldFeesAt(input.logs, s.block);
    const ledgerWant = sum(s.seatStacks) + s.committed + s.unswept + held + s.unclaimedFees;
    if (s.ledgerBalance !== ledgerWant) {
      problems.push(`snapshot ${s.label} (block ${s.block}): HandLedger holds ${s.ledgerBalance}, stacks plus committed plus unswept rake plus held fees ${held} plus unclaimed fees ${s.unclaimedFees} are ${ledgerWant}`);
    }
    if (s.vaultBalance !== sum(s.lobby)) problems.push(`snapshot ${s.label} (block ${s.block}): PlayerVault holds ${s.vaultBalance}, lobby balances sum to ${sum(s.lobby)}`);
  }
  return problems;
}

function playerTxs(txs: readonly ChainTx[], player: Address): ChainTx[] {
  return txs.filter((t) => same(t.from, player));
}

const sponsorTxs = (txs: readonly ChainTx[]): ChainTx[] => txs.filter((t) => t.fn === "sponsorDeposit" && t.status === "success");

/**
 * A sponsored deposit is accounted for to the wei: what the call sent is what its events say arrived, all of it for the
 * owner the call names, and the wallet part is the one the call asked for (sent to the wallet, or to the lobby balance
 * when the wallet would not take it). The wallet checks take the amounts from these events.
 */
export function sponsorProblems(input: Pick<AuditInput, "txs" | "logs" | "expected">): string[] {
  const problems: string[] = [];
  const calls = sponsorTxs(input.txs);
  const { claimWei } = input.expected;
  if (claimWei !== undefined) {
    // Everything an owner got from the faucet: its sponsored deposits and any plain claim from the same account.
    const sponsors = new Set(calls.map((t) => t.from.toLowerCase()));
    const owners = new Set(calls.flatMap((t) => (t.sponsored === undefined ? [] : [t.sponsored.owner.toLowerCase()])));
    for (const owner of owners) {
      const got = sum(
        input.txs
          .filter((t) => t.status === "success" && sponsors.has(t.from.toLowerCase()))
          .filter((t) => (t.fn === "transfer" ? t.to : t.sponsored?.owner)?.toLowerCase() === owner)
          .map((t) => t.value),
      );
      if (got > claimWei) problems.push(`${owner} got ${got} wei from the faucet, more than one claim of ${claimWei}`);
    }
  }
  for (const tx of calls) {
    const name = `sponsorDeposit ${tx.hash}`;
    const paid = input.logs.filter((l) => l.txHash === tx.hash && (l.name === "Deposited" || l.name === "SponsoredToWallet"));
    const arrived = sum(paid.map(amountOf));
    if (arrived !== tx.value) problems.push(`${name} sent ${tx.value} wei, its events account for ${arrived}`);
    const call = tx.sponsored;
    if (call === undefined) {
      problems.push(`${name}: its call could not be read`);
      continue;
    }
    for (const log of paid) if (!same(log.args.owner as Address, call.owner)) problems.push(`${name} credits ${String(log.args.owner)}, but the call names ${call.owner}`);
    const toWallet = paid.filter((l) => l.name === "SponsoredToWallet").map(amountOf);
    const fellBack = paid.filter((l) => l.name === "Deposited").slice(1).map(amountOf);
    const part = sum(toWallet.length > 0 ? toWallet : fellBack);
    if (part !== call.toWallet) problems.push(`${name}: the wallet part is ${part} wei, the call asked for ${call.toWallet}`);
  }
  for (const log of input.logs) {
    if (log.name === "SponsoredToWallet" && !calls.some((t) => t.hash === log.txHash)) problems.push(`SponsoredToWallet of ${amountOf(log)} wei in ${log.txHash}, which is not a successful sponsorDeposit`);
  }
  return problems;
}

/** What the sponsor checks could not do, to be said beside the result. */
export function sponsorNotes(input: Pick<AuditInput, "txs" | "expected">): string[] {
  const count = sponsorTxs(input.txs).length;
  return count === 0 || input.expected.claimWei !== undefined ? [] : [`${count} sponsored deposit(s): the claim amount is not known, so the total each owner got was not checked`];
}

/** Each wallet change is exact, and the players together lose the rake and nothing else (fees aside). */
export function walletProblems(input: AuditInput, totalRake: bigint): string[] {
  return walletProblemsOf(input, totalRake, true);
}

/** With `identity` false only each wallet's own delta is checked (a resumed session, whose total is checked over the whole history instead). */
export function walletProblemsOf(input: AuditInput, totalRake: bigint, identity: boolean): string[] {
  const problems: string[] = [];
  const { players } = input.addresses;
  const b = input.balances;
  let funded = 0n;
  let fees = 0n;
  let before = 0n;
  let held = 0n;
  const sponsoredHashes = new Set(sponsorTxs(input.txs).map((t) => t.hash));
  players.forEach((player, i) => {
    const own = playerTxs(input.txs, player);
    const funding = sum(input.txs.filter((t) => t.fn === "transfer" && t.to !== null && same(t.to, player)).map((t) => t.value));
    const deposits = sum(own.filter((t) => t.fn === "deposit" || t.fn === "depositAndAuthorize").map((t) => t.value));
    const withdrawals = sum(input.logs.filter((l) => l.name === "Withdrawn" && same(l.args.owner as Address, player)).map(amountOf));
    const ownFees = sum(own.map(feePaid));
    const change = (b.walletAfter[i] as bigint) - (b.walletBefore[i] as bigint);
    // What a sponsor paid for this player: into the lobby balance, and into the wallet.
    const ofSponsor = (name: string): bigint => sum(input.logs.filter((l) => l.name === name && sponsoredHashes.has(l.txHash) && same(l.args.owner as Address, player)).map(amountOf));
    const toWallet = ofSponsor("SponsoredToWallet");
    const sponsored = ofSponsor("Deposited") + toWallet;
    const want = funding + toWallet - deposits + withdrawals - ownFees;
    if (change !== want) problems.push(`player ${i}: wallet changed by ${change}, funding ${funding} + sponsored to the wallet ${toWallet} - deposits ${deposits} + withdrawals ${withdrawals} - fees ${ownFees} = ${want}`);
    funded += funding + sponsored;
    fees += ownFees;
    before += b.walletBefore[i] as bigint;
    held += (b.walletAfter[i] as bigint) + (b.lobbyAfter[i] as bigint) + (b.stackAfter[i] as bigint);
  });
  if (!identity) return problems;
  // An outsider's wallet is not ours to measure (it may receive or spend TEL elsewhere), so only what it put into the
  // vault and took out, from the logs, and what it still holds there: deposits - withdrawals - lobby - stack is what it lost.
  let outsiderLoss = 0n;
  (input.addresses.outsiders ?? []).forEach((owner, i) => {
    const deposits = sum(input.logs.filter((l) => l.name === "Deposited" && same(l.args.owner as Address, owner)).map(amountOf));
    const withdrawals = sum(input.logs.filter((l) => l.name === "Withdrawn" && same(l.args.owner as Address, owner)).map(amountOf));
    const lobby = b.outsiderLobbyAfter?.[i];
    const stack = b.outsiderStackAfter?.[i];
    if (lobby === undefined || stack === undefined) {
      problems.push(`outsider ${owner}: no final lobby balance or stack was read`);
      return;
    }
    outsiderLoss += deposits - withdrawals - lobby - stack;
  });
  const lost = before + funded - fees - held + outsiderLoss;
  if (lost !== totalRake) problems.push(`the players together lost ${lost} wei of TEL held (wallet, lobby, stack) beyond fees, the rake plus fees of the settled hands is ${totalRake}`);
  return problems;
}

/** Swept rake arrived at the treasury; what was not swept is still unswept at the end. */
export function rakeProblems(input: AuditInput, totalRake: bigint, sessionStart?: bigint): string[] {
  const problems: string[] = [];
  const allSwept = sum(input.logs.filter((l) => l.name === "RakeSwept").map(amountOf));
  // The treasury balance was read when this session began, so only what was swept since then must have arrived.
  const swept = sessionStart === undefined ? allSwept : sum(input.logs.filter((l) => l.name === "RakeSwept" && l.blockNumber >= sessionStart).map(amountOf));
  const arrived = input.balances.treasuryAfter - input.balances.treasuryBefore;
  const treasuryFees = sum(input.txs.filter((t) => same(t.from, input.addresses.treasury)).map(feePaid));
  if (arrived + treasuryFees !== swept) problems.push(`the treasury gained ${arrived} (fees paid by it ${treasuryFees}), RakeSwept events total ${swept}`);
  const last = input.snapshots[input.snapshots.length - 1];
  if (last !== undefined && last.unswept !== totalRake - allSwept) problems.push(`unswept rake is ${last.unswept}, rake ${totalRake} - swept ${allSwept} = ${totalRake - allSwept}`);
  return problems;
}

/** The audit's own counts from the logs, by the function that emitted them. */
export function countsFromLogs(input: AuditInput): Record<string, number> {
  const byHash = new Map(input.txs.map((t) => [t.hash, t.fn]));
  const emitting = new Set(input.logs.map((l) => l.txHash));
  const counts: Record<string, number> = {};
  for (const hash of emitting) {
    const fn = byHash.get(hash) ?? "unknown";
    counts[fn] = (counts[fn] ?? 0) + 1;
  }
  return counts;
}

/** The audit's counts of hands and transactions equal the runner's. */
export function countProblems(input: AuditInput, hands: number): string[] {
  const problems: string[] = [];
  if (hands !== input.expected.hands) problems.push(`the logs show ${hands} hands, the runner counted ${input.expected.hands}`);
  const own = countsFromLogs(input);
  const kinds = new Set<string>([...Object.keys(own), ...COUNTED_KINDS.filter((k) => (input.expected.txCounts[k] ?? 0) > 0)]);
  for (const kind of kinds) {
    const mine = own[kind] ?? 0;
    const theirs = input.expected.txCounts[kind] ?? 0;
    if (mine !== theirs) problems.push(`${kind}: the logs show ${mine} transactions, the runner counted ${theirs}`);
  }
  const total = Object.values(input.expected.txCounts).reduce((a, b) => a + b, 0);
  // A survivable revert or a late act emits no log, so it is in neither count (scannedCounts leaves it out of the runner's).
  const read = input.txs.length - input.txs.filter((t) => isSurvivableRevert(t, input.addresses)).length - lateActs(input).length;
  if (read !== total) problems.push(`the audit read ${read} transactions, the runner counted ${total}`);
  return problems;
}
