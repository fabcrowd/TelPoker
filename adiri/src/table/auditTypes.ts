import type { Address, Hex } from "viem";

// Everything the audit reads. All of it is fetched from the chain (logs, transactions, receipts, balances) except
// `expected`, the counts the runner passes in to be compared with the audit's own counts from the logs.

export interface ChainLog {
  name: string;
  blockNumber: bigint;
  logIndex: number;
  transactionIndex: number;
  txHash: Hex;
  /** Timestamp (unix seconds) of the block that holds the log. */
  timestamp: bigint;
  args: Readonly<Record<string, unknown>>;
}

export interface ChainTx {
  hash: Hex;
  from: Address;
  to: Address | null;
  /** Only for a creation (`to` is null): the contract the receipt names, so the recorded transaction can be verified against the chain. */
  contractAddress?: Address;
  nonce: number;
  value: bigint;
  blockNumber: bigint;
  /** Timestamp (unix seconds) of the block that holds the transaction. */
  timestamp: bigint;
  transactionIndex: number;
  status: "success" | "reverted";
  gasUsed: bigint;
  /** The gas limit the transaction was sent with. */
  gasLimit: bigint;
  effectiveGasPrice: bigint;
  /** Decoded function name, "transfer" for a plain TEL transfer, "deploy" for a creation. */
  fn: string;
  /** Only for an `act` call: the turn it was signed for, from its calldata. */
  act?: { handId: bigint; seq: number };
  /** Only for a `buyIn` or `requestLeave` call: the player it was relayed for (and the seat and amount of a buy-in), from its calldata. */
  relayed?: { player: Address; seat?: number; amount?: bigint };
  /** Only for a `sponsorDeposit` call: whose lobby balance it pays and the part it asks to send to that wallet, from its calldata. */
  sponsored?: { owner: Address; toWallet: bigint };
  /** Only for a reverted `openHand`, `timeout`, `voidHand`, `buyIn` or `requestLeave`: what a replay at its block answered (see replayRevert). Absent: the node could not replay it. */
  revertReason?: string;
}

/** Balances read at a moment when no hand is open. */
export interface BalanceSnapshot {
  label: string;
  block: bigint;
  ledgerBalance: bigint;
  vaultBalance: bigint;
  treasuryBalance: bigint;
  unswept: bigint;
  /** `unclaimedHandFees(table)`: settled hand fees the relayer has not claimed yet. */
  unclaimedFees: bigint;
  /** Chips committed in the open hand at this block; zero when no hand is open. */
  committed: bigint;
  /** Stack of every table seat, in seat order. */
  seatStacks: bigint[];
  /** Lobby balance of every player, in player order. */
  lobby: bigint[];
}

export interface AuditConfig {
  smallBlind: bigint;
  bigBlind: bigint;
  rakeBps: number;
  rakeCap: bigint;
  maxBuyIn: bigint;
  maxSeats: number;
  /** Hand fee per dealt-in seat, wei. */
  handFee: bigint;
  /** Seconds of `block.timestamp` (the contract's timeouts). */
  actTimeout: number;
  seedTimeout: number;
  settleTimeout: number;
}

export interface AuditAddresses {
  ledger: Address;
  vault: Address;
  treasury: Address;
  relayer: Address;
  operator: Address;
  players: Address[];
  /** Owners other than the run's own wallets who deposited (open-table mode): found in the vault's Deposited logs. */
  outsiders?: Address[];
}

export interface AuditBalances {
  /** Wallet balance of every player just before it was funded. */
  walletBefore: bigint[];
  walletAfter: bigint[];
  lobbyAfter: bigint[];
  stackAfter: bigint[];
  treasuryBefore: bigint;
  treasuryAfter: bigint;
  /** Lobby balance and seat stack of each outsider at the end, in `addresses.outsiders` order. */
  outsiderLobbyAfter?: bigint[];
  outsiderStackAfter?: bigint[];
}

export interface AuditExpected {
  hands: number;
  /** Runner's transaction counts by kind; only kinds the audit can count from the logs are compared. */
  txCounts: Readonly<Record<string, number>>;
  /** Hand ids the caller expects to end voided. */
  voidedHands: readonly bigint[];
  /** Hand id (decimal) to the HandVoided reason it must carry; a hand listed here is also an expected void. */
  voidReasons?: Readonly<Record<string, number>>;
  /** "full" (default): every hand kind must have been played. "settled-only" (open-table mode): at least one settled hand. */
  coverage?: "full" | "settled-only";
  /** The hand fee the run is configured with, wei; the table's on-chain config must carry the same. */
  handFee: bigint;
  /** The faucet's claim amount, wei, where the run knows it: no sponsored owner may have got more in total. */
  claimWei?: bigint;
  /**
   * Set only by an open table on the real chain: a stall or force-exit void in the seed round is accepted when a seat dealt
   * into the hand belongs to none of `ownAddresses` (every address of the run's own keys). Absent: no such void is accepted.
   */
  outsiderVoids?: { ownAddresses: readonly Address[] };
  /** Resumed table: hand id (decimal) to the void that a failed results file of the run already reported as a problem (see judgedVoids in deployFile.ts). */
  judgedVoids?: Readonly<Record<string, { reason: number; file: string }>>;
}

export interface AuditInput {
  chainId: number;
  expectedChainId: number;
  table: number;
  config: AuditConfig;
  addresses: AuditAddresses;
  logs: ChainLog[];
  /** Every transaction of the run: the hashes the runner sent plus every hash found in the logs. */
  txs: ChainTx[];
  snapshots: BalanceSnapshot[];
  balances: AuditBalances;
  expected: AuditExpected;
  /** A resumed open table: the block where this session began and the relayer's nonce then. The logs still run from the deployment block. */
  session?: { startBlock: bigint; relayerNonceAtStart: number };
}

export interface AuditSummary {
  hands: number;
  settled: number;
  voided: number;
  transactions: number;
  /** Count of transactions by function name, over the whole run. */
  byKind: Record<string, number>;
  /** Transactions of each hand by kind, keyed by hand id (decimal). */
  perHand: Record<string, Record<string, number>>;
  gasByKind: Record<string, { count: number; min: string; median: string; max: string }>;
  /** Hand fees in wei (decimal strings). charged, refunded, claimed and relayerGas cover this session (the whole run when not resumed); unclaimed is read at the end. */
  fees: { charged: string; refunded: string; claimed: string; unclaimed: string; relayerGas: string };
  /** Reverted relayer transactions the audit accepts (see revertProblem), with the custom error the chain gave or "reason not checked". */
  toleratedReverts: { hash: Hex; fn: string; reason: string }[];
  /** Late acts, no effect: relayer `act` transactions whose turn a timeout or the player's own transaction had already taken (see lateActs). */
  lateActs: { hash: Hex; handId: string; seq: number; by: "timeout" | "player" }[];
  /** Voids the audit accepts because an outside owner was dealt in and the hand never started, or because the results file `judgedIn` already reported them (hand id decimal). */
  toleratedVoids: { handId: string; reason: number; outsideOwners: Address[]; judgedIn?: string }[];
}

export interface AuditReport {
  problems: string[];
  /** Things the audit saw and did not count as problems (a hand voided in an earlier session). */
  notes?: string[];
  summary: AuditSummary;
}
