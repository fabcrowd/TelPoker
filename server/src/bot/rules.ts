// The pure decisions of a house bot, made from the public table state alone.
import { decide, type LegalView, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";

/** How long a bot stays at a table without a visitor. */
export const IDLE_LEAVE_MS = 30_000;
/** A low lobby balance is topped up to this many buy-ins. */
const TARGET_BUY_INS = 3n;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const NAMES = ["bot_ada", "bot_lin", "bot_kay", "bot_max", "bot_sam", "bot_zoe"] as const;
const NAME_DIGITS = [2, 3, 4, 5, 6, 7, 8, 9] as const;

export interface TableView {
  /** Someone who is no bot holds a seat or has asked for one. */
  visitorPresent: boolean;
  mySeat: PublicSeatView | null;
  /** A buy-in or leave of mine is on its way to the chain. */
  myPending: boolean;
  freeSeats: number[];
  open: boolean;
  /** The server labels bots at this table. */
  labels: boolean;
  /** The players voted this bot out. */
  votedOut: boolean;
}

export function viewTable(state: PublicTableState, me: string, botNames: ReadonlySet<string>): TableView {
  const isBot = (username: string): boolean => username === me || botNames.has(username);
  const taken = new Set(state.seats.map((s) => s.seat));
  for (const p of state.pending) if (p.kind === "buyIn" && p.seat !== null) taken.add(p.seat);
  return {
    visitorPresent:
      state.seats.some((s) => !s.bot && !isBot(s.username)) || state.pending.some((p) => p.kind === "buyIn" && !p.bot && !isBot(p.username)),
    mySeat: state.seats.find((s) => s.username === me) ?? null,
    myPending: state.pending.some((p) => p.username === me),
    freeSeats: Array.from({ length: state.rules.maxSeats }, (_, i) => i).filter((i) => !taken.has(i)),
    open: state.status === "idle" || state.status === "running",
    labels: state.houseBots > 0,
    votedOut: state.votes?.botsOut.includes(me) ?? false,
  };
}

/** A bot never sits where it would not be labeled as one, or where the players voted it out. */
export function shouldSit(v: TableView): boolean {
  return v.open && v.labels && !v.votedOut && v.visitorPresent && v.mySeat === null && !v.myPending && v.freeSeats.length > 0;
}

/** Since when no visitor has been there; null while one is. */
export function absentSince(previous: number | null, visitorPresent: boolean, nowMs: number): number | null {
  return visitorPresent ? null : (previous ?? nowMs);
}

function canLeave(v: TableView): boolean {
  return v.mySeat !== null && !v.mySeat.leaving && !v.mySeat.inHand && !v.myPending;
}

export function shouldLeave(v: TableView, since: number | null, nowMs: number, idleMs: number): boolean {
  if (!canLeave(v)) return false;
  // A seat without the label would pass the bot off as a visitor.
  if (v.mySeat?.bot === false) return true;
  return since !== null && nowMs - since >= idleMs;
}

/** What a stopping bot does next. */
export function stopStep(v: TableView): "leave" | "wait" | "done" {
  if (v.mySeat === null && !v.myPending) return "done";
  return canLeave(v) ? "leave" : "wait";
}

const middle = (min: bigint, max: bigint): bigint => (min + max) / 2n;

/** The middle of the range, or the whole lobby balance when that is less; null when it is under the minimum. */
export function buyInAmount(lobby: bigint, minBuyIn: bigint, maxBuyIn: bigint): bigint | null {
  if (lobby < minBuyIn) return null;
  const wanted = middle(minBuyIn, maxBuyIn);
  return lobby < wanted ? lobby : wanted;
}

export interface FundingPlan {
  /** Wei to move from the wallet to the lobby balance now. */
  deposit: bigint;
  /** Wei the wallet is short of a full top-up. */
  missing: bigint;
  canSit: boolean;
}

export function fundingPlan(input: { lobby: bigint; wallet: bigint; gasReserve: bigint; minBuyIn: bigint; maxBuyIn: bigint }): FundingPlan {
  const { lobby, wallet, gasReserve, minBuyIn, maxBuyIn } = input;
  const buyIn = middle(minBuyIn, maxBuyIn);
  if (lobby >= buyIn) return { deposit: 0n, missing: 0n, canSit: true };
  const wanted = buyIn * TARGET_BUY_INS - lobby;
  const spare = wallet > gasReserve ? wallet - gasReserve : 0n;
  const deposit = spare < wanted ? spare : wanted;
  return { deposit, missing: wanted - deposit, canSit: lobby + deposit >= minBuyIn };
}

/** The names bot number `index` tries, in order. */
export function nameCandidates(index: number): string[] {
  const start = index % NAMES.length;
  const names = [...NAMES.slice(start), ...NAMES.slice(0, start)];
  return [...names, ...NAME_DIGITS.flatMap((digit) => names.map((name) => `${name}${digit}`))];
}

export function retryDelayMs(attempt: number): number {
  return Math.min(RETRY_MIN_MS * 2 ** Math.min(attempt, 30), RETRY_MAX_MS);
}

export interface Move {
  action: 0 | 1 | 2 | 3;
  amount: bigint;
}

/** The calm policy's choice as the protocol's action numbers. */
export function chooseMove(legal: LegalView, boardCount: number, anyAllIn: boolean, roll: number): Move {
  const decision = decide({
    plan: "calm",
    boardCount,
    legal: { fold: legal.fold, check: legal.check, call: legal.call !== null, raise: legal.raiseMin !== null },
    isShort: false,
    anyAllIn,
    raisedOver: false,
    timeoutDone: false,
    isLeaver: false,
    roll,
  });
  if (decision.kind === "raise" && legal.raiseMin !== null) return { action: 3, amount: BigInt(legal.raiseMin) };
  if (decision.kind === "check") return { action: 1, amount: 0n };
  if (decision.kind === "call") return { action: 2, amount: 0n };
  return { action: 0, amount: 0n };
}
