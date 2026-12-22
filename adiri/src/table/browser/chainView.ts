import { Phase } from "@telcoinpoker/shared";
import type { Abi, Address, PublicClient } from "viem";
import { loadAllArtifacts } from "../artifacts.js";
import { secondsLeft } from "../chainTime.js";
import type { Deployment } from "../deploy.js";

// Read-only views of the chain for the orchestrator. Game actions never go through here: they are clicks.
const artifacts = loadAllArtifacts();
const ledgerAbi: Abi = artifacts.HandLedger.abi;
const vaultAbi: Abi = artifacts.PlayerVault.abi;

export interface ChainReader {
  client: PublicClient;
  deployment: Deployment;
}

export interface HandChainView {
  phase: number;
  nextSeq: number;
  betToMatch: bigint;
}

export async function openHandId(r: ChainReader): Promise<bigint> {
  return (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "openHandOf", args: [r.deployment.table] })) as bigint;
}

export async function handChainView(r: ChainReader, handId: bigint): Promise<HandChainView> {
  const v = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "handView", args: [handId] })) as readonly unknown[];
  return { phase: Number(v[0]), nextSeq: Number(v[4]), betToMatch: v[3] as bigint };
}

/** True when the hand can take no further action: it is settled or voided, or the chain shows another hand open. Pass a view that was just read to save its request. */
export async function handIsOver(r: ChainReader, handId: bigint, view?: HandChainView): Promise<boolean> {
  const { phase } = view ?? (await handChainView(r, handId));
  if (phase === Phase.Settled || phase === Phase.Voided) return true;
  const open = await openHandId(r);
  return open !== 0n && open !== handId;
}

const SETTLEMENT_WINDOW_BLOCKS = 20_000n;

/** The HandSettled event of a hand with the seat numbers of its snapshot, or null when the hand has no such event (not settled, or voided). */
export async function settlementOf(r: ChainReader, handId: bigint): Promise<{ seatNumbers: number[]; payouts: bigint[]; uncalled: bigint; handFee: bigint } | null> {
  const head = await r.client.getBlockNumber();
  const floor = head > SETTLEMENT_WINDOW_BLOCKS ? head - SETTLEMENT_WINDOW_BLOCKS : 0n;
  const logs = await r.client.getContractEvents({
    address: r.deployment.ledger, abi: ledgerAbi, eventName: "HandSettled", args: { handId },
    fromBlock: floor > r.deployment.deploymentBlock ? floor : r.deployment.deploymentBlock, toBlock: head,
  });
  const log = logs.at(-1) as { args: { payouts: readonly bigint[]; uncalled: bigint } } | undefined;
  if (log === undefined) return null;
  const meta = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "handMeta", args: [handId] })) as readonly unknown[];
  const handFee = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "handFeeOf", args: [handId] })) as bigint;
  return { seatNumbers: (meta[7] as readonly number[]).map(Number), payouts: [...log.args.payouts], uncalled: log.args.uncalled, handFee };
}

/** Blocks to look back for a turn that was just seen to end. */
const TURN_WINDOW_BLOCKS = 500n;

/**
 * Whether the turn `seq` of the hand, which was just seen to end, was ended by a timeout: its Acted event says so. Null when
 * that event is not found (a node behind the one that answered the view). Two requests.
 */
export async function turnTimedOut(r: ChainReader, handId: bigint, seq: number): Promise<boolean | null> {
  const head = await r.client.getBlockNumber();
  const floor = head > TURN_WINDOW_BLOCKS ? head - TURN_WINDOW_BLOCKS : 0n;
  const logs = (await r.client.getContractEvents({
    address: r.deployment.ledger, abi: ledgerAbi, eventName: "Acted", args: { handId },
    fromBlock: floor > r.deployment.deploymentBlock ? floor : r.deployment.deploymentBlock, toBlock: "latest",
  })) as unknown as { args: { seq: number; timedOut: boolean } }[];
  return logs.find((l) => Number(l.args.seq) === seq)?.args.timedOut ?? null;
}

/** Raise-to that puts the seat's whole stack in: its live stack plus what it has put in this street. */
export async function allInRaiseTo(r: ChainReader, handId: bigint, seat: number): Promise<bigint> {
  const view = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "handView", args: [handId] })) as readonly unknown[];
  const meta = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "handMeta", args: [handId] })) as readonly unknown[];
  const pos = (meta[7] as readonly number[]).findIndex((s) => Number(s) === seat);
  if (pos < 0) throw new Error(`seat ${seat} is not in hand ${handId}`);
  return (view[5] as readonly bigint[])[pos]! + (meta[9] as readonly bigint[])[pos]!;
}

export async function lobbyOf(r: ChainReader, owner: Address): Promise<bigint> {
  return (await r.client.readContract({ address: r.deployment.vault, abi: vaultAbi, functionName: "lobbyBalance", args: [owner] })) as bigint;
}

export async function seatedAt(r: ChainReader, owner: Address): Promise<{ seated: boolean; seat: number }> {
  const [seated, seat] = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "seatOfOwner", args: [r.deployment.table, owner] })) as readonly [boolean, number];
  return { seated, seat: Number(seat) };
}

export async function stackAt(r: ChainReader, seat: number): Promise<bigint> {
  const s = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "seatOf", args: [r.deployment.table, seat] })) as readonly [Address, bigint, boolean];
  return s[1];
}

/** True while a hand is in a phase the chain lets anyone void after its timeout (not Betting). */
export const isVoidablePhase = (phase: number): boolean =>
  phase === Phase.Opened || phase === Phase.Blinds || phase === Phase.AwaitDeal || phase === Phase.AwaitSettle;

/** True when the seat has asked to leave and is still held until the open hand ends. */
export async function seatLeaving(r: ChainReader, seat: number): Promise<boolean> {
  const s = (await r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "seatOf", args: [r.deployment.table, seat] })) as readonly [Address, bigint, boolean];
  return s[2];
}

/** Stack plus commitment plus the hand fee it paid (0 before the hand started) of the seat in the open hand: what it holds after a void. */
export async function stackAtOpen(r: ChainReader, handId: bigint, seat: number): Promise<bigint> {
  const read = (functionName: string): Promise<unknown> => r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName, args: [handId] });
  const [view, meta, fee] = (await Promise.all([read("handView"), read("handMeta"), read("handFeeOf")])) as [readonly unknown[], readonly unknown[], bigint];
  const pos = (meta[7] as readonly number[]).findIndex((s) => Number(s) === seat);
  if (pos < 0) throw new Error(`seat ${seat} is not in hand ${handId}`);
  return (view[5] as readonly bigint[])[pos]! + (view[6] as readonly bigint[])[pos]! + fee;
}

/** The stack held in a seat by each owner at a block, 0 when the owner holds none; reads every seat of the table. */
export async function seatsByOwner(r: ChainReader, owners: readonly Address[], blockNumber: bigint): Promise<bigint[]> {
  const count = r.deployment.config.maxSeats;
  const seats = await Promise.all(Array.from({ length: count }, (_, seat) => r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName: "seatOf", args: [r.deployment.table, seat], blockNumber }))) as (readonly [Address, bigint, boolean])[];
  return owners.map((o) => seats.filter((s) => s[0].toLowerCase() === o.toLowerCase()).reduce((sum, s) => sum + s[1], 0n));
}

export interface TimeoutState {
  phase: number;
  /** The hand's last progress, unix seconds of block.timestamp (handMeta index 1). */
  lastProgress: number;
  actTimeout: number;
  seedTimeout: number;
  settleTimeout: number;
  /** The table seat to act, null when nobody is. */
  actorSeat: number | null;
  /** The seat to act has asked to leave, which lets anyone call `timeout` at once. */
  actorLeaving: boolean;
}

/** What the contract needs before it accepts `timeout` for the open hand's seat to act. */
export async function timeoutState(r: ChainReader, handId: bigint): Promise<TimeoutState> {
  const read = (functionName: string, args: unknown[]): Promise<unknown> => r.client.readContract({ address: r.deployment.ledger, abi: ledgerAbi, functionName, args });
  const [view, meta, cfg] = await Promise.all([read("handView", [handId]), read("handMeta", [handId]), read("tableConfig", [r.deployment.table])]);
  const config = cfg as { actTimeout: number; seedTimeout: number; settleTimeout: number };
  const v = view as readonly unknown[];
  const m = meta as readonly unknown[];
  const toAct = Number(v[2]);
  const seatNumber = (m[7] as readonly number[])[toAct];
  const actorLeaving = seatNumber === undefined ? false : await seatLeaving(r, Number(seatNumber));
  return { phase: Number(v[0]), lastProgress: Number(m[1]), actTimeout: Number(config.actTimeout), seedTimeout: Number(config.seedTimeout), settleTimeout: Number(config.settleTimeout), actorSeat: seatNumber === undefined ? null : Number(seatNumber), actorLeaving };
}

/** Seconds after the hand's last progress that the contract wants before the next move anyone can make: timeout in Betting, voidHand in the other phases. */
export function secondsRequired(s: TimeoutState): number {
  if (s.phase === Phase.Betting) return s.actorLeaving ? 0 : s.actTimeout;
  return s.phase === Phase.Opened ? s.seedTimeout : s.settleTimeout;
}

/** The unix second from which the contract accepts that move. */
export function allowedFromSeconds(s: TimeoutState): number {
  return s.lastProgress + secondsRequired(s);
}

/** Seconds to wait (clock margin included) before that move is safe to send; 0 when it is. */
export function secondsUntilTimeout(s: TimeoutState, nowSeconds: number): number {
  return secondsLeft(s.lastProgress, secondsRequired(s), nowSeconds);
}
