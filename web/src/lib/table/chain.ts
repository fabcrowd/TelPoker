// Chain access: reads go through ctx.reader, transactions through the wallet. No RPC URL, chain ID or address lives here.
import {
  decodeAbiParameters,
  decodeFunctionResult,
  encodeFunctionData,
  encodeEventTopics,
  decodeEventLog,
  numberToHex,
  type Address,
  type Hex,
} from "viem";
import { handLedgerAbi, playerVaultAbi, type TableServiceConfig } from "@telcoinpoker/shared";
import type { Eip1193Provider } from "../wallet";

export interface ChainContext {
  /** The wallet: sends transactions and nothing else is read through it unless it is the reader. */
  provider: Eip1193Provider;
  /** Reads that need no signature: the wallet while it is on the table chain, else a public client (readClient.ts). */
  reader: Eip1193Provider;
  config: TableServiceConfig;
  /** The signed-in wallet address, when there is one: whose seat the exits ask the chain about. */
  owner?: Address | null;
}

export async function ethCall(provider: Eip1193Provider, to: Address, data: Hex): Promise<Hex> {
  return (await provider.request({ method: "eth_call", params: [{ to, data }, "latest"] })) as Hex;
}

export async function walletBalance(provider: Eip1193Provider, owner: Address): Promise<bigint> {
  return BigInt((await provider.request({ method: "eth_getBalance", params: [owner, "latest"] })) as string);
}

export async function walletChainId(provider: Eip1193Provider): Promise<number> {
  return Number.parseInt((await provider.request({ method: "eth_chainId" })) as string, 16);
}

/** The latest block's timestamp, unix seconds, or null when the reader does not serve it. */
export async function latestBlockTime(reader: Eip1193Provider): Promise<number | null> {
  try {
    const block = (await reader.request({ method: "eth_getBlockByNumber", params: ["latest", false] })) as { timestamp?: unknown } | null;
    return typeof block?.timestamp === "string" ? Number(BigInt(block.timestamp)) : null;
  } catch {
    return null;
  }
}

/** The nonce of a transaction the reader's node knows, or null: it may never have heard of a pending one, or have dropped it. */
export async function transactionNonce(reader: Eip1193Provider, hash: Hex): Promise<number | null> {
  const tx = (await reader.request({ method: "eth_getTransactionByHash", params: [hash] })) as { nonce?: unknown } | null;
  return typeof tx?.nonce === "string" ? Number(BigInt(tx.nonce)) : null;
}

/** True when the owner's mined transactions have passed `nonce` and `hash` has no receipt: another transaction took its place. */
export async function wasReplaced(reader: Eip1193Provider, owner: Address, hash: Hex, nonce: number): Promise<boolean> {
  const next = Number(BigInt((await reader.request({ method: "eth_getTransactionCount", params: [owner, "latest"] })) as string));
  if (next <= nonce) return false;
  return (await reader.request({ method: "eth_getTransactionReceipt", params: [hash] })) === null;
}

export async function lobbyBalance(ctx: ChainContext, owner: Address): Promise<bigint> {
  const abi = playerVaultAbi;
  const data = encodeFunctionData({ abi, functionName: "lobbyBalance", args: [owner] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.playerVault, data);
  return decodeFunctionResult({ abi, functionName: "lobbyBalance", data: out });
}

export async function sessionKeyOf(ctx: ChainContext, owner: Address): Promise<{ key: Address; expiry: bigint }> {
  const abi = playerVaultAbi;
  const data = encodeFunctionData({ abi, functionName: "sessionKeyOf", args: [owner] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.playerVault, data);
  const [key, expiry] = decodeFunctionResult({ abi, functionName: "sessionKeyOf", data: out });
  return { key, expiry: BigInt(expiry) };
}

export async function openHandOf(ctx: ChainContext, table: number): Promise<bigint> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "openHandOf", args: [table] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  return BigInt(decodeFunctionResult({ abi, functionName: "openHandOf", data: out }));
}

/** The seat number `owner` holds at the table on the chain, or null for none. */
export async function seatOfOwner(ctx: ChainContext, table: number, owner: Address): Promise<number | null> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "seatOfOwner", args: [table, owner] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  const [seated, seat] = decodeFunctionResult({ abi, functionName: "seatOfOwner", data: out });
  return seated ? Number(seat) : null;
}

/** Whether the chain holds a leave request for the seat. */
export async function seatLeaving(ctx: ChainContext, table: number, seat: number): Promise<boolean> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "seatOf", args: [table, seat] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  return decodeFunctionResult({ abi, functionName: "seatOf", data: out })[2];
}

/** A table's three timeouts, in seconds. */
export interface TableTimeouts {
  actTimeout: number;
  seedTimeout: number;
  settleTimeout: number;
}

/** The table's timeouts from the contract, so they are known with the table service down. Fixed when the table is created. */
export async function tableTimeoutsOf(ctx: ChainContext, table: number): Promise<TableTimeouts> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "tableConfig", args: [table] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  const { actTimeout, seedTimeout, settleTimeout } = decodeFunctionResult({ abi, functionName: "tableConfig", data: out });
  return { actTimeout: Number(actTimeout), seedTimeout: Number(seedTimeout), settleTimeout: Number(settleTimeout) };
}

export interface ChainHandView {
  phase: number;
  table: number;
  /** Snapshot position to act (an index into HandMeta.seats), 255 when none. */
  toAct: number;
  /** The number the next action takes: it rises by one with every turn. */
  nextSeq: number;
}

export async function handView(ctx: ChainContext, handId: bigint): Promise<ChainHandView> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "handView", args: [handId] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  const result = decodeFunctionResult({ abi, functionName: "handView", data: out });
  return { phase: Number(result[0]), table: Number(result[1]), toAct: Number(result[2]), nextSeq: Number(result[4]) };
}

/** Table seat numbers of the hand's snapshot, ascending: the order of the posted hole commitments. */
export async function snapshotSeats(ctx: ChainContext, handId: bigint): Promise<number[]> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "handMeta", args: [handId] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  const result = decodeFunctionResult({ abi, functionName: "handMeta", data: out });
  return result[7].map((s) => Number(s));
}

/** Hand logs are read from this many blocks behind the head: the page only verifies the hand in progress or the one that just finished. */
const LOG_WINDOW_BLOCKS = 5000n;

export interface HandMeta {
  /** Unix seconds of the hand's last progress on the chain: the base of every contract timeout. */
  lastProgress: number;
  /** Table seat numbers by snapshot position. */
  seats: number[];
}

export async function handMetaOf(ctx: ChainContext, handId: bigint): Promise<HandMeta> {
  const abi = handLedgerAbi;
  const data = encodeFunctionData({ abi, functionName: "handMeta", args: [handId] });
  const out = await ethCall(ctx.reader, ctx.config.contracts.handLedger, data);
  const result = decodeFunctionResult({ abi, functionName: "handMeta", data: out });
  return { lastProgress: Number(result[1]), seats: result[7].map((s) => Number(s)) };
}

async function handLogs(ctx: ChainContext, eventName: "StreetDealt" | "HandStarted" | "HandSettled", handId: bigint) {
  const abi = handLedgerAbi;
  const topics = encodeEventTopics({ abi, eventName, args: { handId } });
  // Two reads: the head, then the logs of the window just behind it, filtered by the hand's id topic. A hand older than the window gives no logs.
  const head = BigInt((await ctx.reader.request({ method: "eth_blockNumber" })) as string);
  const from = head > LOG_WINDOW_BLOCKS ? head - LOG_WINDOW_BLOCKS : 0n;
  const to = head;
  return (await ctx.reader.request({
    method: "eth_getLogs",
    params: [{ address: ctx.config.contracts.handLedger, topics, fromBlock: numberToHex(from), toBlock: numberToHex(to) }],
  })) as { data: Hex; topics: [Hex, ...Hex[]] }[];
}

/** The hole commitments posted with street 0 of the hand, in snapshot order, or null when no log is found. */
export async function postedCommitments(ctx: ChainContext, handId: bigint): Promise<Hex[] | null> {
  for (const log of await handLogs(ctx, "StreetDealt", handId)) {
    const decoded = decodeEventLog({ abi: handLedgerAbi, eventName: "StreetDealt", data: log.data, topics: log.topics });
    if (decoded.args.street !== 0) continue;
    const [commitments] = decodeAbiParameters([{ type: "bytes32[]" }], decoded.args.data);
    return [...commitments];
  }
  return null;
}

/** The revealed server seed (HandSettled) and the player seeds (HandStarted), or null while either is missing. */
export async function revealedSeeds(ctx: ChainContext, handId: bigint): Promise<{ serverSeed: Hex; playerSeeds: Hex[] } | null> {
  const [settled, started] = await Promise.all([handLogs(ctx, "HandSettled", handId), handLogs(ctx, "HandStarted", handId)]);
  const s = settled[0];
  const st = started[0];
  if (!s || !st) return null;
  const settledLog = decodeEventLog({ abi: handLedgerAbi, eventName: "HandSettled", data: s.data, topics: s.topics });
  const startedLog = decodeEventLog({ abi: handLedgerAbi, eventName: "HandStarted", data: st.data, topics: st.topics });
  return { serverSeed: settledLog.args.serverSeed, playerSeeds: [...startedLog.args.playerSeeds] };
}

/** `gas`: the transaction's gas limit. Without one the wallet estimates it. */
export type CallData = { to: Address; data: Hex; value?: bigint; gas?: bigint };

/**
 * Fixed gas limits of the four exits. Three wait for a contract timeout. A wallet's estimate runs at the latest block's time, and Adiri
 * makes a block only when a transaction waits: with the table service down that time can stay before the deadline for good, the
 * estimate then answers TooEarly or NotVoidable, and the wallet never sends.
 *
 * The leave request has no deadline but two costs: during a hand it only marks the seat, between hands it frees the seat and credits the
 * lobby balance. An estimate made during a hand would run out of gas if the hand settled before inclusion, so its limit is fixed too.
 * Measured with Foundry and pinned in contracts/test: 34,032 during a hand, 80,132 between hands (first credit of an empty lobby balance).
 *
 * `timeout` and `voidHand` are the server's own limits (DEFAULT_GAS_LIMITS in server/src/table/relayer.ts). Recorded use: `timeout`
 * about 59,000 and `forceExit` 83,000 to 116,000 (adiri/results/fork, 3 seats), `voidHand` 106,950 (one, adiri/results/real).
 * `forceExit` ends in the same `_void` as `voidHand`. Measured with Foundry: 734,206 for the largest `forceExit` (nine seats, all all-in
 * and leaving, empty lobby balances, a hand fee), which leaves a margin of about 8% under 800,000 and is pinned by a Foundry test in
 * contracts/test; 65,456 for a two-seat void from Opened. Telcoin Network charges extra when a transaction uses under a tenth of its
 * limit (tn-reth, `calculate_gas_penalty`), so higher limits would cost the player.
 */
const TIMEOUT_GAS = 500_000n;
const VOID_HAND_GAS = 800_000n;
const FORCE_EXIT_GAS = VOID_HAND_GAS;
const LEAVE_GAS = 150_000n;

export function depositAndAuthorizeCall(ctx: ChainContext, key: Address, expiry: bigint, value: bigint): CallData {
  const data = encodeFunctionData({ abi: playerVaultAbi, functionName: "depositAndAuthorize", args: [key, expiry] });
  return { to: ctx.config.contracts.playerVault, data, value };
}

export function depositCall(ctx: ChainContext, value: bigint): CallData {
  const data = encodeFunctionData({ abi: playerVaultAbi, functionName: "deposit" });
  return { to: ctx.config.contracts.playerVault, data, value };
}

export function authorizeCall(ctx: ChainContext, key: Address, expiry: bigint): CallData {
  const data = encodeFunctionData({ abi: playerVaultAbi, functionName: "authorizeSessionKey", args: [key, expiry] });
  return { to: ctx.config.contracts.playerVault, data };
}

export function withdrawCall(ctx: ChainContext, amount: bigint): CallData {
  return withdrawCallAt(ctx.config.contracts.playerVault, amount);
}

/** `PlayerVault.withdraw(amount)` on a given vault: the current one, or an earlier deployment that still holds the owner's balance. */
export function withdrawCallAt(vault: Address, amount: bigint): CallData {
  const data = encodeFunctionData({ abi: playerVaultAbi, functionName: "withdraw", args: [amount] });
  return { to: vault, data };
}

/** The owner's lobby balance in a given vault, read through the read-only reader. */
export async function lobbyBalanceAt(reader: Eip1193Provider, vault: Address, owner: Address): Promise<bigint> {
  const data = encodeFunctionData({ abi: playerVaultAbi, functionName: "lobbyBalance", args: [owner] });
  const out = await ethCall(reader, vault, data);
  return decodeFunctionResult({ abi: playerVaultAbi, functionName: "lobbyBalance", data: out });
}

export function requestLeaveDirectCall(ctx: ChainContext, table: number): CallData {
  const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "requestLeaveDirect", args: [table] });
  return { to: ctx.config.contracts.handLedger, data, gas: LEAVE_GAS };
}

export function forceExitCall(ctx: ChainContext, table: number): CallData {
  const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "forceExit", args: [table] });
  return { to: ctx.config.contracts.handLedger, data, gas: FORCE_EXIT_GAS };
}

/** `HandLedger.timeout(handId)`: ends the turn of the seat to act. Open to any wallet once the turn's clock has run out. */
export function turnTimeoutCall(ctx: ChainContext, handId: bigint): CallData {
  const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "timeout", args: [handId] });
  return { to: ctx.config.contracts.handLedger, data, gas: TIMEOUT_GAS };
}

export function voidHandCall(ctx: ChainContext, handId: bigint): CallData {
  const data = encodeFunctionData({ abi: handLedgerAbi, functionName: "voidHand", args: [handId] });
  return { to: ctx.config.contracts.handLedger, data, gas: VOID_HAND_GAS };
}
