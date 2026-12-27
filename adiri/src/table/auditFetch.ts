import { decodeFunctionData, parseEventLogs, type Abi, type Address, type Hex, type Log, type PublicClient } from "viem";
import { z } from "zod";
import { loadAllArtifacts } from "./artifacts.js";
import type { AuditBalances, AuditConfig, AuditExpected, AuditInput, BalanceSnapshot, ChainLog, ChainTx } from "./auditTypes.js";
import { discoverRunHashes } from "./auditDiscover.js";
import { replayRevert } from "./auditReplay.js";
import { isRevertTolerableOf } from "./auditReverts.js";
import type { Deployment } from "./deploy.js";

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const handId = z.bigint();

// One schema per event the audit reads. Anything else the contracts emit is dropped.
const EVENT_SCHEMAS: Record<string, z.ZodType<Record<string, unknown>>> = {
  HandOpened: z.object({ table: z.number(), handId, seedHash: hex, buttonSeat: z.number(), seats: z.array(z.number()), owners: z.array(address), keys: z.array(address), stacks: z.array(z.bigint()) }),
  HandStarted: z.object({ handId, playerSeeds: z.array(hex) }),
  BlindPosted: z.object({ handId, seat: z.number(), kind: z.number(), amount: z.bigint() }),
  StreetDealt: z.object({ handId, street: z.number(), data: hex }),
  Acted: z.object({ handId, seq: z.number(), seat: z.number(), action: z.number(), amount: z.bigint(), moved: z.bigint(), timedOut: z.boolean() }),
  HandSettled: z.object({ handId, serverSeed: hex, rake: z.bigint(), uncalled: z.bigint(), payouts: z.array(z.bigint()) }),
  HandVoided: z.object({ handId, reason: z.number(), refunds: z.array(z.bigint()) }),
  BoughtIn: z.object({ table: z.number(), seat: z.number(), owner: address, amount: z.bigint() }),
  LeaveRequested: z.object({ table: z.number(), seat: z.number(), owner: address, immediate: z.boolean() }),
  SeatPaid: z.object({ table: z.number(), seat: z.number(), owner: address, amount: z.bigint() }),
  RakeSwept: z.object({ table: z.number(), treasury: address, amount: z.bigint() }),
  Deposited: z.object({ owner: address, amount: z.bigint() }),
  Withdrawn: z.object({ owner: address, amount: z.bigint() }),
  SponsoredToWallet: z.object({ owner: address, amount: z.bigint() }),
  CreditedFromTable: z.object({ owner: address, amount: z.bigint() }),
  DebitedToTable: z.object({ owner: address, amount: z.bigint() }),
  HandFeeCharged: z.object({ handId, feePerSeat: z.bigint(), seats: z.number() }),
  HandFeeRefunded: z.object({ handId, feePerSeat: z.bigint(), seats: z.number() }),
  BlindsChanged: z.object({ table: z.number(), level: z.number(), smallBlind: z.bigint(), bigBlind: z.bigint() }),
  HandFeesClaimed: z.object({ table: z.number(), relayer: address, amount: z.bigint() }),
};

// Block timestamps are fetched once per distinct block and kept for the life of the client.
const BLOCK_TIME_BATCH = 10;
const blockTimeCache = new WeakMap<PublicClient, Map<bigint, bigint>>();

async function blockTimes(client: PublicClient, numbers: Iterable<bigint>): Promise<Map<bigint, bigint>> {
  const cache = blockTimeCache.get(client) ?? new Map<bigint, bigint>();
  blockTimeCache.set(client, cache);
  const missing = [...new Set(numbers)].filter((n) => !cache.has(n));
  for (let i = 0; i < missing.length; i += BLOCK_TIME_BATCH) {
    const batch = missing.slice(i, i + BLOCK_TIME_BATCH);
    const blocks = await Promise.all(batch.map((blockNumber) => client.getBlock({ blockNumber })));
    blocks.forEach((block, k) => cache.set(batch[k] as bigint, block.timestamp));
  }
  return cache;
}

const LOG_CHUNK_BLOCKS = 2_000n;

async function logsOf(client: PublicClient, contract: Address, abi: Abi, from: bigint, to: bigint): Promise<ChainLog[]> {
  const raw: Log[] = [];
  for (let start = from; start <= to; start += LOG_CHUNK_BLOCKS) {
    const end = start + LOG_CHUNK_BLOCKS - 1n < to ? start + LOG_CHUNK_BLOCKS - 1n : to;
    raw.push(...(await client.getLogs({ address: contract, fromBlock: start, toBlock: end })));
  }
  const parsed = parseEventLogs({ abi, logs: raw });
  const times = await blockTimes(client, parsed.filter((l) => EVENT_SCHEMAS[l.eventName] !== undefined).map((l) => l.blockNumber));
  return parsed.flatMap((log) => {
    const schema = EVENT_SCHEMAS[log.eventName];
    if (schema === undefined) return [];
    return [
      {
        name: log.eventName,
        blockNumber: log.blockNumber,
        timestamp: times.get(log.blockNumber) as bigint,
        logIndex: log.logIndex,
        transactionIndex: log.transactionIndex,
        txHash: log.transactionHash,
        args: schema.parse(log.args),
      },
    ];
  });
}

/** One transaction as the audit and the run's record see it. Exported for its test. */
export async function txOf(client: PublicClient, hash: Hex, abi: Abi): Promise<ChainTx> {
  const [tx, receipt] = await Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })]);
  const timestamp = (await blockTimes(client, [receipt.blockNumber])).get(receipt.blockNumber) as bigint;
  let fn = "unknown";
  let act: ChainTx["act"];
  let relayed: ChainTx["relayed"];
  let sponsored: ChainTx["sponsored"];
  if (tx.to === null || tx.to === undefined) fn = "deploy";
  else if (tx.input === "0x") fn = "transfer";
  else {
    try {
      const call = decodeFunctionData({ abi, data: tx.input });
      fn = call.functionName;
      if (fn === "act") act = { handId: (call.args as readonly unknown[])[0] as bigint, seq: Number((call.args as readonly unknown[])[1]) };
      if (fn === "sponsorDeposit") sponsored = { owner: (call.args as readonly unknown[])[0] as Address, toWallet: (call.args as readonly unknown[])[1] as bigint };
      if (fn === "requestLeave") relayed = { player: (call.args as readonly unknown[])[0] as Address };
      if (fn === "buyIn") relayed = { player: (call.args as readonly unknown[])[0] as Address, seat: Number((call.args as readonly unknown[])[2]), amount: (call.args as readonly unknown[])[3] as bigint };
    } catch {
      fn = "unknown";
    }
  }
  const revertReason = receipt.status === "reverted" && tx.to && isRevertTolerableOf(fn)
    ? await replayRevert(client, abi, { from: tx.from, to: tx.to, data: tx.input, gas: tx.gas, blockNumber: receipt.blockNumber })
    : undefined;
  return {
    hash,
    from: tx.from,
    to: tx.to ?? null,
    ...(receipt.contractAddress ? { contractAddress: receipt.contractAddress } : {}),
    nonce: tx.nonce,
    value: tx.value,
    blockNumber: receipt.blockNumber,
    timestamp,
    transactionIndex: receipt.transactionIndex,
    status: receipt.status,
    gasUsed: receipt.gasUsed,
    gasLimit: tx.gas,
    effectiveGasPrice: receipt.effectiveGasPrice,
    fn,
    ...(act !== undefined ? { act } : {}),
    ...(relayed !== undefined ? { relayed } : {}),
    ...(sponsored !== undefined ? { sponsored } : {}),
    ...(revertReason !== undefined ? { revertReason } : {}),
  };
}

/** The node's head now. Without `cacheTime: 0` viem repeats an answer for up to 4 s, and a read up to that block misses what was mined since. */
const freshHead = (client: PublicClient): Promise<bigint> => client.getBlockNumber({ cacheTime: 0 });

const HEAD_TIMEOUT_MS = 60_000;
const HEAD_POLL_MS = 500;

/**
 * The one block the final audit reads everything at. It is never before the last transaction of the run: not before a block
 * the runner logged, and not before the relayer's last transaction, which the server may have sent without the runner seeing
 * it. Call it when every sender of the run is done. Throws when the node does not get there, instead of auditing a part of the run.
 */
export async function auditHead(client: PublicClient, relayer: Address, loggedBlocks: readonly bigint[], wait: { timeoutMs?: number; pollMs?: number } = {}): Promise<bigint> {
  const lastLogged = loggedBlocks.reduce((a, b) => (b > a ? b : a), 0n);
  const relayerSent = await client.getTransactionCount({ address: relayer, blockTag: "latest" });
  const deadline = Date.now() + (wait.timeoutMs ?? HEAD_TIMEOUT_MS);
  for (;;) {
    const head = await freshHead(client);
    if (head >= lastLogged && (await client.getTransactionCount({ address: relayer, blockNumber: head })) >= relayerSent) return head;
    if (Date.now() >= deadline) throw new Error(`the node's head ${head} does not hold the whole run: its last logged transaction is in block ${lastLogged}, the relayer has sent ${relayerSent}`);
    await new Promise((resolve) => setTimeout(resolve, wait.pollMs ?? HEAD_POLL_MS));
  }
}

/**
 * Reads balances, stacks and the chips committed in the open hand, every value at one pinned block. A hand may be open:
 * its committed chips are part of the ledger's balance (PLAN 3.1).
 */
export async function takeSnapshot(client: PublicClient, deployment: Deployment, players: readonly Address[], label: string, atBlock?: bigint): Promise<BalanceSnapshot> {
  const artifacts = loadAllArtifacts();
  const { ledger, vault, treasury, table, config } = deployment;
  const seats = Array.from({ length: config.maxSeats }, (_, s) => s);
  const blockNumber = atBlock ?? (await freshHead(client));
  const at = { blockNumber };
  const [ledgerBalance, vaultBalance, treasuryBalance, unswept, unclaimedFees, openHand, stacks, lobby] = await Promise.all([
    client.getBalance({ address: ledger, ...at }),
    client.getBalance({ address: vault, ...at }),
    client.getBalance({ address: treasury, ...at }),
    client.readContract({ address: ledger, abi: artifacts.HandLedger.abi, functionName: "unsweptRake", args: [table], ...at }),
    client.readContract({ address: ledger, abi: artifacts.HandLedger.abi, functionName: "unclaimedHandFees", args: [table], ...at }),
    client.readContract({ address: ledger, abi: artifacts.HandLedger.abi, functionName: "openHandOf", args: [table], ...at }),
    Promise.all(seats.map((s) => client.readContract({ address: ledger, abi: artifacts.HandLedger.abi, functionName: "seatOf", args: [table, s], ...at }))),
    Promise.all(players.map((p) => client.readContract({ address: vault, abi: artifacts.PlayerVault.abi, functionName: "lobbyBalance", args: [p], ...at }))),
  ]);
  let committed = 0n;
  if ((openHand as bigint) !== 0n) {
    const view = (await client.readContract({ address: ledger, abi: artifacts.HandLedger.abi, functionName: "handView", args: [openHand as bigint], ...at })) as readonly unknown[];
    committed = (view[6] as readonly bigint[]).reduce((a, b) => a + b, 0n);
  }
  return {
    label,
    block: blockNumber,
    ledgerBalance,
    vaultBalance,
    treasuryBalance,
    unswept: unswept as bigint,
    unclaimedFees: unclaimedFees as bigint,
    committed,
    seatStacks: (stacks as readonly (readonly [Address, bigint, boolean])[]).map((s) => s[1]),
    lobby: lobby as bigint[],
  };
}

export interface FetchArgs {
  client: PublicClient;
  deployment: Deployment;
  players: readonly Address[];
  /** Hashes of every transaction the runner sent; the audit adds every hash it finds in the logs. */
  runHashes: readonly Hex[];
  snapshots: BalanceSnapshot[];
  balances: AuditBalances;
  expected: AuditExpected;
  expectedChainId: number;
  /** When set, every block from here to the head is scanned for the run's transactions (see auditDiscover.ts). */
  scanFrom?: bigint;
  /** Owners outside the run's own wallets (open-table mode). */
  outsiders?: readonly Address[];
  /** The block to read up to (see auditHead); the node's head when absent. */
  toBlock?: bigint;
}

/** The logs of the run's contracts from the deployment block to the head, in chain order. */
export async function fetchRunLogs(client: PublicClient, deployment: Deployment): Promise<ChainLog[]> {
  const artifacts = loadAllArtifacts();
  const latest = await freshHead(client);
  const [ledgerLogs, vaultLogs] = await Promise.all([
    logsOf(client, deployment.ledger, artifacts.HandLedger.abi, deployment.deploymentBlock, latest),
    logsOf(client, deployment.vault, artifacts.PlayerVault.abi, deployment.deploymentBlock, latest),
  ]);
  return [...ledgerLogs, ...vaultLogs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
}

/** The fetch layer: chain data only, no driver memory. */
export async function fetchAuditInput(args: FetchArgs): Promise<AuditInput> {
  const { client, deployment } = args;
  const artifacts = loadAllArtifacts();
  const latest = args.toBlock ?? (await freshHead(client));
  const [ledgerLogs, vaultLogs, chainId, onChainConfig] = await Promise.all([
    logsOf(client, deployment.ledger, artifacts.HandLedger.abi, deployment.deploymentBlock, latest),
    logsOf(client, deployment.vault, artifacts.PlayerVault.abi, deployment.deploymentBlock, latest),
    client.getChainId(),
    client.readContract({ address: deployment.ledger, abi: artifacts.HandLedger.abi, functionName: "tableConfig", args: [deployment.table] }),
  ]);
  const logs = [...ledgerLogs, ...vaultLogs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
  const scanned = args.scanFrom === undefined ? [] : await discoverRunHashes(client, deployment, args.players, args.scanFrom, latest);
  const hashes = [...new Set<Hex>([...args.runHashes, ...scanned, ...logs.map((l) => l.txHash)])];
  const combined = [...artifacts.HandLedger.abi, ...artifacts.PlayerVault.abi, ...artifacts.ComplianceRegistry.abi] as Abi;
  const txs: ChainTx[] = [];
  for (const hash of hashes) txs.push(await txOf(client, hash, combined));
  const cfg = onChainConfig as AuditConfig;
  const config: AuditConfig = {
    smallBlind: cfg.smallBlind, bigBlind: cfg.bigBlind, rakeBps: cfg.rakeBps, rakeCap: cfg.rakeCap, maxSeats: cfg.maxSeats,
    maxBuyIn: cfg.maxBuyIn, handFee: cfg.handFee, actTimeout: cfg.actTimeout, seedTimeout: cfg.seedTimeout, settleTimeout: cfg.settleTimeout,
  };
  return {
    chainId,
    expectedChainId: args.expectedChainId,
    table: deployment.table,
    config,
    addresses: {
      ledger: deployment.ledger,
      vault: deployment.vault,
      treasury: deployment.treasury,
      relayer: deployment.relayer,
      operator: deployment.operator,
      players: [...args.players],
      ...(args.outsiders !== undefined ? { outsiders: [...args.outsiders] } : {}),
    },
    logs,
    txs,
    snapshots: args.snapshots,
    balances: args.balances,
    expected: args.expected,
  };
}
