import type { Address, PublicClient } from "viem";
import { ADIRI } from "../../network.js";
import type { Mode } from "../../mode.js";
import type { Entry, TxRecord } from "../../results.js";
import { RECEIPT_TIMEOUT_MS } from "../../signer.js";
import { auditRun } from "../audit.js";
import { auditHead, fetchAuditInput, fetchRunLogs, takeSnapshot } from "../auditFetch.js";
import type { AuditBalances, AuditInput, AuditReport, BalanceSnapshot, ChainLog, ChainTx } from "../auditTypes.js";
import { lateActs } from "../auditMoney.js";
import { isSurvivableRevert } from "../auditReverts.js";
import type { Actor, RunLog } from "../chain.js";
import { HAND_FEE_WEI } from "../config.js";
import type { Deployment } from "../deploy.js";
import { VOID_FORCE_EXIT } from "../auditVoid.js";
import { claimHandFees, sweepRake } from "../driverMoney.js";
import { discoverOutsiders } from "./playClose.js";
import { seatsByOwner, type ChainReader } from "./chainView.js";
import { speedOf, type ServerHandTiming, type SpeedReport } from "./speed.js";
import { waitUntil } from "./player.js";
import type { PlayerWallet } from "./walletBridge.js";
import type { RunStats } from "./runTypes.js";

export interface AuditPlan {
  client: PublicClient;
  deployment: Deployment;
  relayer: Actor;
  wallets: readonly PlayerWallet[];
  log: RunLog;
  stats: RunStats;
  snapshots: BalanceSnapshot[];
  before: { wallets: bigint[]; treasury: bigint };
  treasury: Address;
  startBlock: bigint;
  voidedHands: readonly bigint[];
  /** Open-table mode: outside owners are found from the chain's logs and added to the money identity; one settled hand is the coverage rule. */
  openTable?: boolean;
  /** Addresses whose transactions the runner did not send and that own nothing in the vault: the sponsor of a direct claim. */
  senders?: readonly Address[];
  /** Open table on the real chain only: every address of the run's own keys, so the audit can tell a void with an outside owner dealt in. */
  outsiderVoids?: { ownAddresses: readonly Address[] };
  /** A resumed table: the relayer's nonce when this session began. The audit then reads the whole history but counts only this session. */
  resume?: { relayerNonceAtStart: number; judgedVoids: NonNullable<AuditInput["expected"]["judgedVoids"]> };
  print: (line: string) => void;
}

const sameAddress = (a: Address, b: Address): boolean => a.toLowerCase() === b.toLowerCase();

/** Pure: no transaction of the relayer is waiting for a block. */
export function relayerIdle(nonces: { mined: number; pending: number }): boolean {
  return nonces.pending <= nonces.mined;
}

/**
 * A server that was killed may leave a sweep, a claim or another call waiting for a block. The runner sends nothing with the
 * relayer key, and reads nothing it decides from, until those are in; otherwise the same call could go out twice and revert.
 */
export async function waitForRelayerIdle(relayer: Actor): Promise<void> {
  const { publicClient, address, guard } = relayer.signer;
  const count = (blockTag: "latest" | "pending"): Promise<number> => guard(() => publicClient.getTransactionCount({ address, blockTag }));
  await waitUntil("the relayer's pending transactions", RECEIPT_TIMEOUT_MS, async () => {
    // Pending first: a block between the two reads can only raise the mined count.
    const pending = await count("pending");
    return relayerIdle({ mined: await count("latest"), pending }) ? true : undefined;
  }, 1_000);
}

/** After the server is gone the relayer's nonce line is free again: sweep what the server left unswept. */
export async function sweepLeftoverRake(plan: AuditPlan): Promise<boolean> {
  await plan.relayer.rig.resync();
  const env = { deployment: plan.deployment, relayer: plan.relayer, players: [], log: plan.log, client: plan.client, chainId: ADIRI.chainId, print: plan.print };
  return sweepRake(env);
}

/** After the server is gone: the relayer claims the settled hand fees the server left unclaimed, so a clean close leaves none. Returns the amount claimed by this call. */
export async function claimLeftoverFees(plan: AuditPlan): Promise<bigint> {
  await plan.relayer.rig.resync();
  const env = { deployment: plan.deployment, relayer: plan.relayer, players: [], log: plan.log, client: plan.client, chainId: ADIRI.chainId, print: plan.print };
  return claimHandFees(env);
}

/** Pure: the sum of the amounts of the HandFeesClaimed events of the table (the server's claims and the runner's own). */
export function claimedTotal(logs: readonly { name: string; args: Readonly<Record<string, unknown>> }[], table: number): bigint {
  return logs.filter((l) => l.name === "HandFeesClaimed" && Number(l.args.table) === table).reduce((sum, l) => sum + (l.args.amount as bigint), 0n);
}

/** Everything the table's relayer claimed in all sessions, read from the chain's own events. */
export async function claimedFeesFromChain(client: PublicClient, deployment: Deployment): Promise<bigint> {
  return claimedTotal(await fetchRunLogs(client, deployment), deployment.table);
}

/** The results entry for the claimed total; the same entry in every run kind. */
export function claimedFeesEntry(totalWei: bigint, conditions: string): Entry {
  return {
    id: "table.handFeesClaimed", label: "Hand fees claimed by the relayer", value: String(totalWei), unit: "wei", sampleSize: 1,
    method: "sum of the HandFeesClaimed events of the table, read from the chain after the close (the server's claims and the runner's own)", conditions, date: new Date().toISOString(),
  };
}

/** Receipts of the wallet transactions the pages sent must all be in before the chain is read. */
export async function settleWallets(wallets: readonly PlayerWallet[]): Promise<string[]> {
  await Promise.all(wallets.map((w) => w.settled()));
  return wallets.flatMap((w) => w.failures);
}

/**
 * Pure: the runner's logged counts plus the scanned transactions of the relayer and the outside owners that the runner did
 * not send itself. A survivable revert and a late act are left out: they emit no log, so the audit's own counts do not hold them either.
 */
export function scannedCounts(args: {
  logged: Readonly<Record<string, number>>;
  known: readonly string[];
  txs: readonly ChainTx[];
  /** The run's logs, which tell a late act from one that is missing its event. */
  logs?: readonly ChainLog[];
  addresses: AuditInput["addresses"];
  outsiders: readonly Address[];
  fromBlock?: bigint;
}): Record<string, number> {
  const known = new Set(args.known.map((h) => h.toLowerCase()));
  const late = new Set(lateActs({ txs: [...args.txs], logs: [...(args.logs ?? [])], addresses: args.addresses }).map((a) => a.hash));
  const counts = { ...args.logged };
  for (const tx of args.txs) {
    if (args.fromBlock !== undefined && tx.blockNumber < args.fromBlock) continue;
    if (known.has(tx.hash.toLowerCase()) || !(sameAddress(tx.from, args.addresses.relayer) || args.outsiders.some((o) => sameAddress(tx.from, o)))) continue;
    if (isSurvivableRevert(tx,args.addresses) || late.has(tx.hash)) continue;
    counts[tx.fn] = (counts[tx.fn] ?? 0) + 1;
  }
  return counts;
}

/**
 * Reads the chain only: the final balances, every transaction found by scanning blocks, and the audit. The runner's own
 * counts are its logged transactions plus the relayer transactions it found by scanning; the audit compares them with its
 * counts from the event logs.
 */
export async function auditFromChain(plan: AuditPlan): Promise<{ report: AuditReport; input: AuditInput }> {
  const { client, deployment, stats } = plan;
  const addresses = plan.wallets.map((w) => w.address);
  const open = plan.openTable === true;
  const outsiders = open ? await discoverOutsiders({ client, deployment }, [...addresses, deployment.relayer, deployment.operator, deployment.treasury]) : [];
  // The money, the logs and the transactions are all read up to this block, which holds every transaction of the run.
  const head = await auditHead(client, deployment.relayer, plan.log.txs.map((t) => BigInt(t.record.blockNumber)));
  const last = await takeSnapshot(client, deployment, [...addresses, ...outsiders], "final", head);
  plan.snapshots.push(last);
  const stacks = open ? await seatsByOwner({ client, deployment }, [...addresses, ...outsiders], last.block) : addresses.map((_, i) => last.seatStacks[i] as bigint);
  const balances: AuditBalances = {
    walletBefore: plan.before.wallets,
    walletAfter: await Promise.all(addresses.map((a) => client.getBalance({ address: a, blockNumber: head }))),
    lobbyAfter: last.lobby.slice(0, addresses.length),
    stackAfter: stacks.slice(0, addresses.length),
    treasuryBefore: plan.before.treasury,
    treasuryAfter: await client.getBalance({ address: plan.treasury, blockNumber: head }),
    ...(open ? { outsiderLobbyAfter: last.lobby.slice(addresses.length), outsiderStackAfter: stacks.slice(addresses.length) } : {}),
  };
  const fetched = await fetchAuditInput({
    client, deployment, players: addresses, runHashes: plan.log.hashes(), snapshots: plan.snapshots, balances,
    expected: { hands: 0, txCounts: {}, voidedHands: [], handFee: HAND_FEE_WEI }, expectedChainId: ADIRI.chainId, scanFrom: plan.startBlock, toBlock: head,
    ...(open ? { outsiders } : {}),
  });
  const txCounts = scannedCounts({
    logged: plan.log.countsByKind(), known: plan.log.hashes(), txs: fetched.txs, logs: fetched.logs, addresses: fetched.addresses, outsiders: [...outsiders, ...(plan.senders ?? [])],
    ...(plan.resume !== undefined ? { fromBlock: plan.startBlock } : {}),
  });
  // The last-read snapshot's stack for each player's own seat is by seat number, which is the player's index only at the start.
  const reasons = open ? {} : Object.fromEntries(plan.voidedHands.map((id) => [String(id), VOID_FORCE_EXIT]));
  const session = plan.resume === undefined ? {} : { session: { startBlock: plan.startBlock, relayerNonceAtStart: plan.resume.relayerNonceAtStart } };
  const input: AuditInput = { ...fetched, ...session, expected: { hands: stats.handsSeen.size, txCounts, voidedHands: plan.voidedHands, voidReasons: reasons, handFee: HAND_FEE_WEI, ...(plan.outsiderVoids !== undefined ? { outsiderVoids: plan.outsiderVoids } : {}), ...(plan.resume !== undefined ? { judgedVoids: plan.resume.judgedVoids } : {}), ...(open ? { coverage: "settled-only" as const } : {}) } };
  return { report: auditRun(input), input };
}

/** The speed of the session. A run that failed before its audit has no logs yet: then they are read here, and without them the chain's numbers read "not available". */
export async function sessionSpeed(args: { mode: Mode; logs: readonly ChainLog[] | undefined; reader: ChainReader | undefined; server: readonly ServerHandTiming[]; fromBlock?: bigint }): Promise<SpeedReport> {
  const { mode, reader, server, fromBlock } = args;
  const logs = args.logs ?? (reader === undefined ? [] : await fetchRunLogs(reader.client, reader.deployment).catch(() => []));
  return speedOf({ mode, logs, server, ...(fromBlock !== undefined ? { fromBlock } : {}) });
}

/** A creation has no `to`; its record carries the created contract instead, which the verify step requires. */
export const toRecord = (tx: ChainTx): TxRecord => ({
  hash: tx.hash, from: tx.from, to: tx.to, ...(tx.contractAddress !== undefined ? { contractAddress: tx.contractAddress } : {}), nonce: tx.nonce, gasUsed: String(tx.gasUsed), effectiveGasPrice: String(tx.effectiveGasPrice),
  blockNumber: String(tx.blockNumber), transactionIndex: tx.transactionIndex, status: tx.status,
});

/** Every transaction found on the chain, then the runner's own later transactions (the sweep back to the test wallet). */
export function allRecords(input: AuditInput, log: RunLog): TxRecord[] {
  const seen = new Set(input.txs.map((t) => t.hash.toLowerCase()));
  return [...input.txs.map(toRecord), ...log.txs.map((t) => t.record).filter((r) => !seen.has(r.hash.toLowerCase()))];
}

export interface TimingSummary {
  samples: number;
  medianMs: number;
  maxMs: number;
}

export function summarizeLatency(values: readonly number[]): TimingSummary {
  const sorted = [...values].sort((a, b) => a - b);
  return { samples: sorted.length, medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0, maxMs: sorted[sorted.length - 1] ?? 0 };
}

/** Transactions that emitted a hand event, per hand: median and mean over the hands in the audit's per-hand table. */
export function perHandCounts(report: AuditReport): { median: number; mean: number } {
  const totals = Object.values(report.summary.perHand).map((row) => Object.values(row).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  if (totals.length === 0) return { median: 0, mean: 0 };
  return { median: totals[Math.floor(totals.length / 2)] as number, mean: totals.reduce((a, b) => a + b, 0) / totals.length };
}

export function extraEntries(args: { conditions: string; stats: RunStats; latency: TimingSummary; perHand: { median: number; mean: number }; shots: number; hands: number; feesClaimedWei: bigint }): Entry[] {
  const date = new Date().toISOString();
  const e = (id: string, label: string, value: string | number, unit: string, sampleSize: number, method: string): Entry => ({
    id, label, value: String(value), unit, sampleSize: Math.max(sampleSize, 1), method, conditions: args.conditions, date,
  });
  return [
    e("table.browser.txPerHand", "Transactions per hand (median)", args.perHand.median, "transactions", args.hands, `median over hands of the transactions that emitted a hand event; mean ${args.perHand.mean.toFixed(1)}`),
    e("table.browser.actLatency", "Click to inclusion of an action (median)", args.latency.medianMs, "ms", args.latency.samples, `time from the click on a player page until the chain's next action number rose, polled every 100 ms; max ${args.latency.maxMs} ms`),
    e("table.browser.deckChecks", "Verify deck results that were ok", args.stats.deckChecksOk, "checks", args.stats.deckChecksOk + args.stats.deckChecksBad, "the page's own Verify deck button, which re-derives the deck from the chain"),
    e("table.browser.handsSeen", "Hands seen in the pages", args.stats.handsSeen.size, "hands", args.stats.handsSeen.size, "distinct hand numbers the player pages showed"),
    e("table.browser.screenshots", "Screenshots written", args.shots, "files", args.shots, "one per page at each milestone"),
    claimedFeesEntry(args.feesClaimedWei, args.conditions),
  ];
}
