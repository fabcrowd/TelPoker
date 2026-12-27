// WebSocket protocol and HTTP types of the table service (PLAN 3.12). Wei, hand IDs and nonces travel as decimal
// strings; there is no bigint in JSON. Every client message has a zod schema, and the server parses before it acts.
import { isAddress, type Address, type Hex } from "viem";
import { z } from "zod";
import type { EventView } from "./events.js";

export const TABLE_WS_PATH = "/ws";
/** Largest client frame the server accepts, in bytes. */
export const MAX_CLIENT_FRAME_BYTES = 4096;
export const MAX_WEI_DIGITS = 40;

const decimal = (maxDigits: number) => z.string().regex(new RegExp(`^(0|[1-9][0-9]{0,${maxDigits - 1}})$`));
const weiString = decimal(MAX_WEI_DIGITS);
const handIdString = decimal(20);
const nonceString = decimal(78);
const addressString = z
  .string()
  .refine((v) => isAddress(v, { strict: false }), { message: "not an EVM address" })
  .transform((v) => v as Address);
const signatureString = z
  .string()
  .regex(/^0x[0-9a-fA-F]{130}$/)
  .transform((v) => v as Hex);
const bytes32String = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/)
  .transform((v) => v as Hex);
const tableId = z.number().int().min(1).max(0xffff_ffff);
const seatNumber = z.number().int().min(0).max(8);
const deadlineSeconds = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const claimIdString = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

// ---------------------------------------------------------------- client to server

export const authMessageSchema = z.object({ type: z.literal("auth"), owner: addressString, signature: signatureString });
export const watchMessageSchema = z.object({ type: z.literal("watch"), table: tableId });
export const seedMessageSchema = z.object({
  type: z.literal("seed"),
  table: tableId,
  handId: handIdString,
  seat: seatNumber,
  playerSeed: bytes32String,
  signature: signatureString,
});
export const actionMessageSchema = z.object({
  type: z.literal("action"),
  table: tableId,
  handId: handIdString,
  seq: z.number().int().min(0).max(0xffff_ffff),
  /** 0 fold, 1 check, 2 call, 3 raise-to. */
  action: z.number().int().min(0).max(3),
  amount: weiString,
  deadline: deadlineSeconds,
  signature: signatureString,
});
export const buyInMessageSchema = z.object({
  type: z.literal("buyIn"),
  table: tableId,
  seat: seatNumber,
  amount: weiString,
  nonce: nonceString,
  deadline: deadlineSeconds,
  signature: signatureString,
});
export const leaveMessageSchema = z.object({
  type: z.literal("leave"),
  table: tableId,
  nonce: nonceString,
  deadline: deadlineSeconds,
  signature: signatureString,
});
/**
 * Turns cards of the hand that just ended face up for the whole table; everything else stays mucked. Not signed: it moves no chips, and
 * the connection has proved the session key. A card once shown stays shown.
 */
export const showCardsMessageSchema = z.object({
  type: z.literal("showCards"),
  table: tableId,
  handId: handIdString,
  /** Which of the two cards to show, in the order of the player's own hand. Neither: the player mucks, and the table stops waiting for them. */
  cards: z.tuple([z.boolean(), z.boolean()]),
});
/** What a table can vote on: sending a house bot away, bringing one in (into `seat`, or any free seat), or doubling the blinds. */
export const motionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("removeBot"), seat: seatNumber }),
  z.object({ kind: z.literal("addBot"), seat: seatNumber.optional() }),
  z.object({ kind: z.literal("raiseBlinds") }),
]);
/** Votes move no chips and are not signed: the connection has proved the session key, as for `watch`. */
export const startVoteMessageSchema = z.object({ type: z.literal("startVote"), table: tableId, motion: motionSchema });
export const castVoteMessageSchema = z.object({ type: z.literal("castVote"), table: tableId, voteId: z.string().min(1).max(40), yes: z.boolean() });
/** Gives up the sender's held seat. It moves no chips, so like a vote it is not signed. */
export const releaseSeatMessageSchema = z.object({ type: z.literal("releaseSeat"), table: tableId });
/**
 * Asks for the seat of a house bot at a full table: the table removes the bot between two hands and holds the seat for the sender's
 * ordinary buy-in. It moves no chips of the sender, so it is not signed. `releaseSeat` takes it back. `claimId` is the sender's own
 * name for this claim, shown again with it, so a page can tell it from another tab's claim. No rule of the table depends on it.
 */
export const claimSeatMessageSchema = z.object({ type: z.literal("claimSeat"), table: tableId, seat: seatNumber, claimId: claimIdString.optional() });
export const pingMessageSchema = z.object({ type: z.literal("ping") });
const blindLevelSeen = z.number().int().min(0).max(255);
/** What a host does at once, without a vote: the bots and the blinds, and nothing about a person's seat, chips, cards or hand. */
export const hostActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("removeBot"), seat: seatNumber }),
  z.object({ kind: z.literal("addBot"), seat: seatNumber.optional() }),
  // `level`: the blind level the host saw. A press against another level is refused, so two presses never make two changes.
  z.object({ kind: z.literal("raiseBlinds"), level: blindLevelSeen }),
  z.object({ kind: z.literal("lowerBlinds"), level: blindLevelSeen }),
  z.object({ kind: z.literal("resetBlinds"), level: blindLevelSeen }),
]);
/** From a host only: an account that holds an admin pass. The server checks the pass itself; the connection has proved the session key. */
export const hostActMessageSchema = z.object({ type: z.literal("hostAct"), table: tableId, act: hostActionSchema });

export const clientMessageSchema = z.discriminatedUnion("type", [
  authMessageSchema,
  watchMessageSchema,
  seedMessageSchema,
  actionMessageSchema,
  buyInMessageSchema,
  leaveMessageSchema,
  showCardsMessageSchema,
  startVoteMessageSchema,
  castVoteMessageSchema,
  releaseSeatMessageSchema,
  claimSeatMessageSchema,
  pingMessageSchema,
  hostActMessageSchema,
]);

export type ClientAuthMessage = z.output<typeof authMessageSchema>;
export type ClientWatchMessage = z.output<typeof watchMessageSchema>;
export type ClientSeedMessage = z.output<typeof seedMessageSchema>;
export type ClientActionMessage = z.output<typeof actionMessageSchema>;
export type ClientBuyInMessage = z.output<typeof buyInMessageSchema>;
export type ClientLeaveMessage = z.output<typeof leaveMessageSchema>;
export type ClientShowCardsMessage = z.output<typeof showCardsMessageSchema>;
export type ClientStartVoteMessage = z.output<typeof startVoteMessageSchema>;
export type ClientCastVoteMessage = z.output<typeof castVoteMessageSchema>;
export type ClientReleaseSeatMessage = z.output<typeof releaseSeatMessageSchema>;
export type ClientClaimSeatMessage = z.output<typeof claimSeatMessageSchema>;
export type ClientHostActMessage = z.output<typeof hostActMessageSchema>;
export type HostAction = z.output<typeof hostActionSchema>;
export type Motion = z.output<typeof motionSchema>;
export type ClientMessage = z.output<typeof clientMessageSchema>;

/** The text a client signs with its session key to prove it holds the key. Binds the chain and the contract. */
export function tableAuthMessage(input: { chainId: number; handLedger: Address; nonce: string }): string {
  return [
    "TelcoinPoker table session",
    `Chain: ${input.chainId}`,
    `Table contract: ${input.handLedger.toLowerCase()}`,
    `Nonce: ${input.nonce}`,
    "Signing this sends no transaction and costs no gas.",
  ].join("\n");
}

// ---------------------------------------------------------------- server to client

export type TableStatus = "starting" | "idle" | "running" | "halted" | "stopped";
export type HandStage = "opening" | "seeds" | "dealing" | "betting" | "settling";

export interface TableRulesView {
  smallBlind: string;
  bigBlind: string;
  minBuyIn: string;
  maxBuyIn: string;
  maxSeats: number;
  rakeBps: number;
  rakeCap: string;
  /** The contract's `actTimeout`, in seconds. */
  actionSeconds: number;
  /** Wei each dealt-in seat pays per hand, kept by the table at settle and refunded on a void. Optional for older clients. */
  handFee?: string;
  /** The contract's timeouts in seconds of chain time. `actTimeout` equals `actionSeconds`. Optional for older clients. */
  actTimeout?: number;
  seedTimeout?: number;
  settleTimeout?: number;
}

export interface PublicSeatView {
  seat: number;
  username: string;
  country: string;
  stack: string;
  leaving: boolean;
  /** A house bot the players voted out, until the table has removed it between two hands. */
  votedOut?: true;
  inHand: boolean;
  folded: boolean;
  allIn: boolean;
  /** Chips committed on the current street. */
  streetBet: string;
  /** Chips committed in the whole hand. */
  committed: string;
  /** A house bot: a program the operator runs. It is labeled wherever the seat is shown. */
  bot: boolean;
  /** The portrait the player chose, as a code (identity/portrait.ts); null for the automatic one. Absent from a server that predates portraits. */
  portrait?: string | null;
  /**
   * The seat's cards, tabled before the hand has settled. Present only in an all-in hand that nobody can bet in any more, and only once
   * the whole board is on the chain. Absent from a server that does not table hands.
   */
  hole?: [number, number];
}

export interface LegalView {
  fold: boolean;
  check: boolean;
  /** Chips a call pays (capped at the stack), or null when nothing is owed. */
  call: string | null;
  /** Raise-to bounds: the seat's total street commitment after the raise. Null when raising is not allowed. */
  raiseMin: string | null;
  raiseMax: string | null;
}

export interface TurnView {
  seat: number;
  seq: number;
  legal: LegalView;
  /**
   * Wall-clock milliseconds when the action clock ends: the contract's deadline (`lastProgress` plus `actTimeout`, chain time) moved to
   * the server's clock by the offset the server measured from recent blocks. The one to count down to; the server sends no `deadlineAt`.
   */
  deadlineMs: number;
  /** Unix seconds when the contract lets anyone time this turn out: the hand's `lastProgress` plus `actTimeout`. */
  deadlineAt?: number;
  /**
   * The server holds this seat's signed action for this turn and is sending it to the chain. It says nothing about which action.
   * Absent until then, and always absent from a server older than this field.
   */
  received?: true;
}

/**
 * What an entry of `PublicHandView.actions` was. A call or raise that leaves the seat with no chips is `allIn`
 * (a blind that does so keeps its blind kind). `bet` is a raise-to over a street bet of zero. A timeout that checks
 * is reported as `check`; one that folds is `timeoutFold`.
 */
export type HandActionKind = "smallBlind" | "bigBlind" | "fold" | "check" | "call" | "bet" | "raise" | "allIn" | "timeoutFold";

/**
 * One confirmed change of chips or status, in chain order. Only confirmed steps appear.
 * `seq` is the contract's action number (timeouts use one too); the two blinds come before the first action and use
 * -2 (small blind) and -1 (big blind), so sorting by `seq` gives the exact order.
 * `amount` is the wei the seat added by this step and `to` the seat's total commitment on `street` afterwards,
 * both decimal strings.
 */
export interface HandActionView {
  seq: number;
  seat: number;
  street: number;
  kind: HandActionKind;
  amount: string;
  to: string;
}

export interface PublicHandView {
  handId: string;
  stage: HandStage;
  buttonSeat: number | null;
  street: number;
  board: number[];
  pot: string;
  betToMatch: string;
  turn: TurnView | null;
  /** Unix seconds of the hand's last progress on the chain, the base of every contract timeout. Optional for older clients. */
  lastProgress?: number;
  /** Every confirmed step of this hand so far, in order. Optional so older clients keep working. */
  actions?: HandActionView[];
}

export interface PendingView {
  id: string;
  kind: "buyIn" | "leave";
  username: string;
  seat: number | null;
  amount: string | null;
  /** The request is a house bot's, as on `PublicSeatView`. */
  bot: boolean;
}

/** A free seat kept for the player who ran out of chips in it. The table service's promise, not the contract's. */
export interface SeatHoldView {
  seat: number;
  username: string;
  /** Wall-clock milliseconds, server clock, as `TurnView.deadlineMs`. */
  untilMs: number;
  /** The seat was claimed from a house bot, not run out of chips in. */
  claim?: true;
  /** The `claimId` of the claim this hold came from, when it had one. */
  claimId?: string;
}

/** A house bot's seat somebody has asked for, until the table has removed the bot or dropped the claim. */
export interface SeatClaimView {
  seat: number;
  username: string | null;
  /** As the claimant sent it; absent when it sent none. */
  claimId?: string;
}

export interface HandResultSeat {
  seat: number;
  username: string;
  folded: boolean;
  /** Null when the hand was voided before the deal. */
  hole: [number, number] | null;
  /**
   * Which of the two cards lie face up at the table; the others are mucked. Every card is public on the chain once the hand has settled,
   * so this is table manners and not secrecy. Absent from a server without muck and show: every hand that was not folded is face up.
   */
  shown?: [boolean, boolean];
  committed: string;
  payout: string;
  /** Wei this seat paid as hand fee and did not get back: "0" with no fee or after a void. Optional for older clients. */
  handFee?: string;
  /** A house bot's seat, as on `PublicSeatView`: the seat may be free by the time the result is shown. */
  bot: boolean;
}

/**
 * One pot after rake, in award order (main pot first). `winners` split `amount`; a winner's amounts over all pots
 * add up to the seat's `payout`. Chips returned to a player because nobody matched them (the uncalled part) are not
 * a pot: they appear in `payout` and in `uncalled`, but in no entry of `pots`.
 */
export interface PotView {
  amount: string;
  winners: { seat: number; amount: string }[];
}

export interface HandResultView {
  handId: string;
  voided: boolean;
  board: number[];
  seats: HandResultSeat[];
  rake: string;
  uncalled: string;
  /** Optional so older clients keep working. */
  pots?: PotView[];
  /** Sum of the seats' `handFee`. Optional for older clients. */
  handFeeTotal?: string;
}

export interface VoteView {
  id: string;
  motion: Motion;
  /** The username of the bot the vote would remove; null for every other motion. */
  bot: string | null;
  startedBy: string;
  /** Usernames of everyone who may vote: the people seated and connected when it started. Never a bot. */
  voters: string[];
  yes: string[];
  no: string[];
  /** Yes votes that pass it: more than half of the voters. */
  needed: number;
  /** Wall-clock milliseconds, server clock. */
  endsAtMs: number;
  /** Usernames of the people seated now who are not among the voters. Absent when there is nobody. */
  late?: string[];
  /** The blinds a vote to raise them would bring. Absent for every other motion. */
  blinds?: { smallBlind: string; bigBlind: string };
}

export interface LastVoteView {
  id: string;
  motion: Motion;
  bot: string | null;
  passed: boolean;
  endedAtMs: number;
  /** The yes votes and how many were needed. Absent from an older table service. */
  yes?: number;
  needed?: number;
}

/** What the host did last, for the one line everybody at the table sees. */
export interface HostActView {
  id: string;
  act: HostAction["kind"];
  /** The username of the bot that was removed; null otherwise. */
  bot: string | null;
  /** The action ended a vote that was running. */
  endedVote?: true;
}

/**
 * Whether the blinds can be raised by a vote. `agreed`: a passed raise waits for the hand to end. `max`: a further raise would leave the
 * largest buy-in worth too few big blinds. `fixed`: this table's contract cannot change its blinds.
 */
export type BlindsVoteState = "open" | "agreed" | "max" | "fixed";

export interface VotesView {
  open: VoteView | null;
  last: LastVoteView | null;
  blinds: BlindsVoteState;
  /** The blinds a raise brings; null when none can come. */
  nextBlinds: { smallBlind: string; bigBlind: string } | null;
  /** Usernames of the bots voted out. They stay away until no person is seated. */
  botsOut: string[];
  /**
   * A running or just ended vote to add a bot. It travels here, with `open` or `last` null, because a page from before this vote reads
   * any vote there that names no bot as a vote on the blinds. Absent for every other vote.
   */
  addOpen?: VoteView;
  addLast?: LastVoteView;
  /** Players who may not start a vote yet, after one of theirs did not pass. Absent when there is nobody. */
  waits?: { username: string; untilMs: number }[];
  /** The blind level in force with the next hand (0 is the start level) and whether it can be doubled. Absent when the blinds are fixed. */
  level?: number;
  canDouble?: boolean;
  /** What the host did last. Absent when the host has done nothing at this table. */
  hostAct?: HostActView;
}

export interface PublicTableState {
  table: number;
  /** The number people know the table by, on a replacement table only; absent: `table`. */
  number?: number;
  status: TableStatus;
  haltReason: string | null;
  rules: TableRulesView;
  /** How many house bots join when a visitor sits down (`bots.wanted`). 0 for a table without bots. */
  houseBots: number;
  /**
   * The table's house bots and the players' votes on them. `max`: the house bots of the table, 0 at a players-only table. `wanted`: how
   * many should be seated while a person is at the table. `seats`: seats kept for a bot right now. Absent from an older table service,
   * which takes no vote to add a bot.
   */
  bots?: { max: number; wanted: number; seats: number[] };
  seats: PublicSeatView[];
  pending: PendingView[];
  /** Seats held for players who ran out of chips; empty when there are none. Absent only from an older table service, which holds no seat. */
  holds?: SeatHoldView[];
  /** Claimed bot seats; empty when there are none. Absent only from an older table service, which takes no claim. */
  claims?: SeatClaimView[];
  hand: PublicHandView | null;
  lastResult: HandResultView | null;
  handsPlayed: number;
  /**
   * A hand the server could not finish (it restarted in the middle of it) is being timed out and voided. `untilMs`: the best
   * estimate of when that is over, server clock. Absent otherwise.
   */
  recovering?: { untilMs: number };
  /** The table's votes. Absent from a server that has none. */
  votes?: VotesView;
  /** The table's scheduled event that is ahead or running (PLAN §3.18), or null. Absent from an older table service. */
  event?: EventView | null;
}

export type TableErrorCode =
  | "BAD_MESSAGE"
  | "NOT_AUTHENTICATED"
  | "AUTH_FAILED"
  | "NO_PROFILE"
  | "UNKNOWN_TABLE"
  | "NOT_SEATED"
  | "NOT_YOUR_TURN"
  | "STALE"
  | "ILLEGAL"
  | "REJECTED"
  | "HALTED"
  | "REMOVED"
  | "RATE_LIMITED";

export type ServerMessage =
  | { type: "hello"; nonce: string; chainId: number; handLedger: Address; authMessage: string }
  | { type: "authed"; owner: Address; username: string | null; bot: boolean }
  | { type: "state"; state: PublicTableState }
  /** Sent to the owner of the seat only, after the hole deal is on chain. */
  | { type: "hole"; table: number; handId: string; seat: number; cards: [number, number]; salt: Hex }
  /** Sent to the owner of a snapshot seat: sign Seed(table, handId, seat, playerSeed) with the session key. */
  | { type: "seedRequest"; table: number; handId: string; seat: number; deadlineMs: number }
  | { type: "result"; table: number; result: HandResultView }
  /** `table`: the table the error is about, when it is about one. */
  | { type: "error"; code: TableErrorCode; message: string; table?: number }
  | { type: "pong" }
  /** Sent to a proven connection whose account is a host, and again with false when the server finds that it is not one any more. */
  | { type: "host"; host: boolean };

// ---------------------------------------------------------------- HTTP

export interface TableServiceConfig {
  chainId: number;
  contracts: { complianceRegistry: Address; playerVault: Address; handLedger: Address };
  tables: { table: number; rules: TableRulesView }[];
  /** Absolute ws(s) URL of the game channel. */
  wsUrl: string;
  explorerUrl: string | null;
}
