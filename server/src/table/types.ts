// Interfaces between the table loop and the outside world: the chain, the connected clients and the identity store.
import type { HandActionView, PhaseValue, ServerMessage } from "@telcoinpoker/shared";
import type { Address, Hex } from "viem";

export interface OnChainTableConfig {
  smallBlind: bigint;
  bigBlind: bigint;
  minBuyIn: bigint;
  maxBuyIn: bigint;
  maxSeats: number;
  rakeBps: number;
  rakeCap: bigint;
  /** Seconds of chain time (block.timestamp), not blocks. */
  actTimeout: number;
  seedTimeout: number;
  settleTimeout: number;
  relayer: Address;
  /** Wei debited from every dealt-in seat per hand; 0n when the table has none. */
  handFee: bigint;
}

export interface ChainSeat {
  seat: number;
  owner: Address;
  stack: bigint;
  leaving: boolean;
}

export interface TableChainState {
  config: OnChainTableConfig;
  seats: ChainSeat[];
  /** 0n when no hand is open. */
  openHandId: bigint;
  unsweptRake: bigint;
  /** Hand fees the relayer has not claimed yet. */
  unclaimedFees: bigint;
  /** How many times the blinds of creation are doubled now; null when the table's contract cannot change its blinds. */
  blindLevel: number | null;
}

/** The block a transaction was included in: where the contract stores block.timestamp as lastProgress, this is that value. */
export interface BlockTime {
  /** Unix seconds; null when the block could not be read. */
  blockTime: number | null;
}

/** The HandOpened event: the seats of the snapshot, ascending, with owners, session keys and stacks. */
export interface HandSnapshot extends BlockTime {
  handId: bigint;
  buttonSeat: number;
  seats: number[];
  owners: Address[];
  keys: Address[];
  stacks: bigint[];
  blockNumber: bigint;
}

export interface HandStatus {
  phase: PhaseValue;
  /** Unix seconds of the hand's last progress: the base of every contract timeout. */
  lastProgress: number;
  /** Table seat number of the seat to act while the hand is in Betting, else null. */
  actorSeat: number | null;
}

export interface Included extends BlockTime {
  blockNumber: bigint;
  txHash: Hex;
}

export interface ActedEvent {
  seq: number;
  seat: number;
  action: number;
  amount: bigint;
  moved: bigint;
  timedOut: boolean;
}

/** The table's blinds after a change. */
export interface Blinds {
  level: number;
  smallBlind: bigint;
  bigBlind: bigint;
}

export interface BlindEvent {
  seat: number;
  /** 0 small, 1 big. */
  kind: number;
  amount: bigint;
}

/** What the relayer needs to take an opened hand to its first turn. */
export interface HandStart {
  handId: bigint;
  /** In snapshot order, like `seedSigs`. */
  playerSeeds: Hex[];
  seedSigs: Hex[];
  smallBlindSeat: number;
  bigBlindSeat: number;
  /** abi.encode(bytes32[]) of the hole commitments. */
  commitments: Hex;
}

export interface StreetDeal {
  /** 1 flop, 2 turn, 3 river. */
  street: number;
  /** The card bytes. */
  data: Hex;
}

export interface HandStarted extends BlockTime {
  small: BlindEvent;
  big: BlindEvent;
}

export interface SettledEvent {
  kind: "settled";
  rake: bigint;
  uncalled: bigint;
  payouts: bigint[];
}

export interface VoidedEvent {
  kind: "voided";
  reason: number;
  refunds: bigint[];
}

export interface BuyInCall {
  kind: "buyIn";
  player: Address;
  table: number;
  seat: number;
  amount: bigint;
  nonce: bigint;
  deadline: bigint;
  signature: Hex;
}

export interface LeaveCall {
  kind: "leave";
  player: Address;
  table: number;
  nonce: bigint;
  deadline: bigint;
  signature: Hex;
}

export interface ActCall {
  kind: "act";
  handId: bigint;
  seq: number;
  action: number;
  amount: bigint;
  deadline: bigint;
  signature: Hex;
}

/** A call whose arguments come from a player. It is simulated before it is queued, so a bad one never reverts. */
export type PlayerCall = BuyInCall | LeaveCall | ActCall;

export type ActResult = ({ applied: true; event: ActedEvent } & BlockTime) | { applied: false };

/** Why the chain would not let a player buy in once a claimed seat is free. */
export type ClaimBlocker = "staff" | "paused" | "flagged" | "balance" | "sessionKey";

/** A claim needs a session key that lasts at least this long: the hand, the removal and the buy-in come first. */
export const CLAIM_KEY_MARGIN_SECONDS = 600;

/**
 * Everything the table loop does on the chain. A write queues its transaction at once, in call order, and resolves
 * when the transaction is included. Any revert, failed send or timeout halts the relayer behind it: the promise
 * rejects with HaltedError and every later write rejects too.
 */
/** A settled hand, with what each dealt-in seat had when it was opened and after its settlement. */
export interface SettledStacks {
  handId: bigint;
  rows: { owner: Address; stack: bigint; stackAfter: bigint }[];
}

export interface ChainAdapter {
  /** The table's settled hands with an id above `after`, oldest first, from the contract's events; a voided hand is not
   *  one. Nothing before `sinceMs` is looked for. Reads only. */
  settledSince(table: number, after: bigint, sinceMs: number): Promise<SettledStacks[]>;
  readonly chainId: number;
  readonly handLedger: Address;
  blockNumber(): Promise<bigint>;
  loadTable(table: number): Promise<TableChainState>;
  /** One seat as the chain holds it now; an empty seat has the zero address as owner. */
  seatOf(table: number, seat: number): Promise<ChainSeat>;
  handStatus(handId: bigint): Promise<HandStatus>;
  /** How far the server's clock is ahead of the chain's, in ms, from recent blocks of this table's own transactions. Added to every due time. */
  clockSkewMs(): number;
  /** Add to a chain time in ms to get the server's clock at that moment. For showing a deadline; never early. */
  clockOffsetMs(): number;
  /** Acted events of the hand with seq at least `fromSeq`, in chain order. */
  readActed(handId: bigint, fromSeq: number): Promise<ActedEvent[]>;
  /** Null when the call would succeed now, else the reason. Never sends. */
  simulate(call: PlayerCall): Promise<string | null>;
  /** Null when the hand cannot open now (not enough eligible seats, paused); no transaction is sent then. */
  openHand(table: number, handId: bigint, seedHash: Hex): Promise<HandSnapshot | null>;
  /** startHand, both blinds and the hole commitments, sent back to back; resolves when all four are included. */
  startAndDeal(start: HandStart): Promise<HandStarted>;
  /** One street, or the consecutive ones of an all-in run-out sent back to back; resolves with the last when all are included. */
  dealStreets(handId: bigint, streets: readonly StreetDeal[]): Promise<Included>;
  act(call: ActCall): Promise<ActResult>;
  /**
   * Time-gated: rejects with TooEarlyError, without halting, when the chain's clock has not reached the deadline yet, and
   * with SupersededError when the hand already left Betting.
   */
  timeout(handId: bigint): Promise<ActedEvent & BlockTime>;
  settle(handId: bigint, serverSeed: Hex): Promise<Included & (SettledEvent | VoidedEvent)>;
  /** Time-gated like `timeout`. */
  voidHand(handId: bigint): Promise<Included & VoidedEvent>;
  buyIn(call: BuyInCall): Promise<Included>;
  requestLeave(call: LeaveCall): Promise<Included>;
  /**
   * Sweeps the rake and claims the hand fees, sent back to back; resolves when all is included. What the chain says there is
   * nothing of is not sent.
   */
  sweepAndClaim(table: number, what: { rake: boolean; fees: boolean }): Promise<void>;
  /** Stops every later write: the table's engine and the chain disagree, so nothing more may be sent. */
  halt(reason: string): void;
  /** The owner's session key when it is set and unexpired at the latest block, else null. */
  activeSessionKey(owner: Address): Promise<Address | null>;
  /** Reads only. Null when the player could buy in for `minBuyIn` and sign for it a while yet. */
  claimBlocker(player: Address, minBuyIn: bigint): Promise<ClaimBlocker | null>;
  /** Relayer-only leave of a seat: paid at once; the contract refuses a seat in the open hand. Rejects with CallRevertedError, without halting, when the chain refuses it. */
  removeSeat(table: number, seat: number): Promise<Included>;
  /** Relayer-only, between hands: the blinds of creation times 2^level. Null, with nothing sent, when the chain would refuse it. */
  setBlindLevel(table: number, level: number): Promise<Blinds | null>;
}

/** Outbound side of the connections. */
export interface TableSink {
  /** To every connection watching the table. Public state only. */
  publish(table: number, message: ServerMessage): void;
  /** To every authenticated connection of the owner. */
  sendTo(owner: Address, message: ServerMessage): void;
  isOnline(owner: Address): boolean;
  /** Whether an authenticated connection of the owner watches this table. */
  isWatching(owner: Address, table: number): boolean;
  /** When the owner's last connection closed (ms, server clock). Null while online, and when no close is known since the server started. */
  offlineSince(owner: Address): number | null;
  /** `key` is the owner's active session key: signs out the owner's connections that proved another one. */
  keepKey(owner: Address, key: Address): void;
}

export interface Identity {
  username: string;
  country: string;
  /** The chosen portrait code; absent or null means the automatic one. */
  portrait?: string | null;
  /** The operator's own account (`players.excluded_reason`). Never part of the table's public state. */
  staff?: true;
}

export type IdentityResolver = (owner: Address) => Promise<Identity | null>;

/**
 * A settled hand as the statistics need it. Seats are in snapshot order. It holds no seed. The table loop passes the final board and
 * the players' hole cards along with it (`HandReveal`), only after the hand has settled, when every card is public on chain; the
 * recorder stores them so that each player can see their own.
 */
export interface SettledHand {
  handId: string;
  table: number;
  endedAt: Date;
  bigBlind: bigint;
  /** Board cards dealt: 0, 3, 4 or 5. */
  boardCount: number;
  /** `payout` is after rake and holds the uncalled chips; the hand fee is in neither amount. */
  seats: { seat: number; owner: Address; committed: bigint; payout: bigint; folded: boolean }[];
  actions: readonly HandActionView[];
  rake: bigint;
  uncalled: bigint;
}

/** Takes every settled hand once its result is published. It must return at once and never throw. */
export interface SettledHandSink {
  record(hand: SettledHand): void;
}

export class HaltedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "HaltedError";
  }
}

/**
 * A player-signed relayed call (buy-in or leave) that was included and reverted. The player's own wallet can make a queued
 * call revert after its simulation passed, so this fails that one request only. The nonce is spent and the line goes on.
 * Also a refused removeSeat: the player may have left from their own wallet first, so the table re-reads the seat and decides.
 */
export class CallRevertedError extends Error {
  constructor(kind: string) {
    super(`The chain refused your ${kind}.`);
    this.name = "CallRevertedError";
  }
}

/**
 * A time-gated call (timeout, voidHand) that the chain refused because its clock had not reached the deadline yet.
 * The chain's timestamp is the block producer's clock and a simulation sees a stale one, so the caller waits and retries.
 */
export class TooEarlyError extends Error {
  constructor(kind: string) {
    super(`${kind} was too early by the chain's clock`);
    this.name = "TooEarlyError";
  }
}

/** A call that was refused before anything was sent. The table keeps running. */
export class RejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RejectedError";
  }
}

const LONG_HEX = /0x[0-9a-fA-F]{64,}/g;
const BARE_LONG_HEX = /\b[0-9a-fA-F]{64,}\b/g;
const MAX_REASON = 240;

/** First line of an error with long hex strings (calldata can hold a server seed) removed. */
export function safeReason(error: unknown): string {
  const record = error as { shortMessage?: unknown; message?: unknown } | null;
  const raw =
    typeof record?.shortMessage === "string"
      ? record.shortMessage
      : typeof record?.message === "string"
        ? record.message
        : String(error);
  const line = raw.split("\n")[0] ?? "error";
  return line.replace(LONG_HEX, "[hex]").replace(BARE_LONG_HEX, "[hex]").slice(0, MAX_REASON);
}

/**
 * While a person at the table may still show or muck a live hand, the next hand waits until they have, at most this many
 * `handGapMs` after the settle: 8 s with the usual 4 s, and short on a table that runs with a short pause.
 */
export const CHOICE_GAPS = 2;

/** Timing of a table loop. Every duration is in milliseconds. */
export interface LoopOptions {
  /** How long to wait for the signed seeds after openHand before the hand is voided. */
  seedWaitMs: number;
  /** Pause when no hand can open (too few seats, a seat offline, the chain refused). */
  idlePollMs: number;
  /** Pause after a hand ended without being played. */
  voidBackoffMs: number;
  /** Least time from the settle to the next openHand, so players see the showdown. Not applied after a void. */
  handGapMs: number;
  /** Added to that pause for every street an all-in hand ran out, because the page turns those cards one by one. */
  runoutStreetMs: number;
  /** After a player shows cards the next hand waits at least this long, at most once this long over the pause. */
  showCardsMs: number;
  /** A signed action or relayed call must expire at least this many seconds from now, or it may expire in the queue. */
  minDeadlineSeconds: number;
  /** Rake and hand fees are swept and claimed after this many hands that earned either. */
  sweepEveryRakedHands: number;
  /** Added to a contract deadline before the server sends the time-gated call: the chain's clock is the block producer's. */
  timeoutMarginMs: number;
  /** Wait before a time-gated call that reverted as too early is sent again. */
  tooEarlyRetryMs: number;
  /** A seat whose player is offline this long without a break is removed when no hand can open. */
  offlineGraceMs: number;
  /** How long the seat of a player who ran out of chips is kept for them. */
  seatHoldMs: number;
  seatReadLimitMs: number;
}

/**
 * Longer than a page needs to reconnect after a network blip (it waits 15 s at most between tries), and shorter than two turn
 * clocks of 45 s, so a closed page holds the table up for less time than an idle one. The message to the player says a minute.
 */
export const OFFLINE_GRACE_MS = 60_000;

/** A minute to decide between topping up and leaving. The popup's countdown reads the hold's own deadline. */
export const SEAT_HOLD_MS = 60_000;
/** How long a settle waits for the read that says whether a seat was leaving; without an answer no seat is held. */
export const SEAT_READ_LIMIT_MS = 2_000;

/** The contract's deadlines count the block producer's clock; stay this far behind it before sending a timeout. */
export const TIMEOUT_SAFETY_MARGIN_MS = 3_000;
export const TOO_EARLY_RETRY_MS = 2_000;
/** A time-gated call is retried this many times after a too-early revert, then the table halts as for any failed call. */
export const TOO_EARLY_MAX_RETRIES = 5;

export const DEFAULT_LOOP_OPTIONS: LoopOptions = {
  seedWaitMs: 20_000,
  idlePollMs: 3_000,
  voidBackoffMs: 5_000,
  handGapMs: 4_000,
  runoutStreetMs: 1_000,
  showCardsMs: 2_500,
  minDeadlineSeconds: 600,
  sweepEveryRakedHands: 10,
  timeoutMarginMs: TIMEOUT_SAFETY_MARGIN_MS,
  tooEarlyRetryMs: TOO_EARLY_RETRY_MS,
  offlineGraceMs: OFFLINE_GRACE_MS,
  seatHoldMs: SEAT_HOLD_MS,
  seatReadLimitMs: SEAT_READ_LIMIT_MS,
};
