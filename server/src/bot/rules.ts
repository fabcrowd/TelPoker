// The pure decisions of a house bot around the hands, made from the public table state alone. Its play is in strategy.ts.
import { eventMoment, isEventOver, takesNewPlayers, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";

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
  /** The bots seated and buying in are already as many as the server wants. Never with a server that states no number. */
  enoughBots: boolean;
  /** Seats the server is keeping for a bot. */
  keptSeats: number[];
  /** The players voted this bot out. */
  votedOut: boolean;
  /** My stack is above zero and cannot pay the hand fee: the table deals me no more hands. */
  shortStack: boolean;
  /** The table's scheduled event keeps bots out (PLAN 3.18): it takes no new players, or it is a tournament's. */
  closed: boolean;
}

export function viewTable(state: PublicTableState, me: string, botNames: ReadonlySet<string>, nowMs: number = Date.now()): TableView {
  const event = state.event ?? null;
  const isBot = (username: string): boolean => username === me || botNames.has(username);
  const taken = new Set(state.seats.map((s) => s.seat));
  for (const p of state.pending) if (p.kind === "buyIn" && p.seat !== null) taken.add(p.seat);
  // A held seat is refused to everyone else, and the person it is held for is still at the table.
  const holds = state.holds ?? [];
  for (const h of holds) taken.add(h.seat);
  const mySeat = state.seats.find((s) => s.username === me) ?? null;
  const stack = BigInt(mySeat?.stack ?? "0");
  const atTable = new Set([
    // The server no longer counts a voted-out bot, which keeps its seat until the hand is over.
    ...state.seats.filter((s) => (s.bot || isBot(s.username)) && !s.votedOut).map((s) => s.username),
    ...state.pending.filter((p) => p.kind === "buyIn" && (p.bot || isBot(p.username))).map((p) => p.username),
  ]);
  return {
    visitorPresent:
      state.seats.some((s) => !s.bot && !isBot(s.username)) ||
      state.pending.some((p) => p.kind === "buyIn" && !p.bot && !isBot(p.username)) ||
      holds.some((h) => !isBot(h.username)),
    mySeat,
    myPending: state.pending.some((p) => p.username === me),
    freeSeats: Array.from({ length: state.rules.maxSeats }, (_, i) => i).filter((i) => !taken.has(i)),
    open: state.status === "idle" || state.status === "running",
    // With a number wanted, houseBots is that number and can be 0 at a table that has bots.
    labels: (state.bots?.max ?? state.houseBots) > 0,
    enoughBots: state.bots !== undefined && atTable.size >= state.bots.wanted,
    keptSeats: state.bots?.seats ?? [],
    votedOut: state.votes?.botsOut.includes(me) ?? false,
    shortStack: stack > 0n && stack <= BigInt(state.rules.handFee ?? "0"),
    closed: event !== null && (!takesNewPlayers(event, nowMs) || (event.kind === "tournament" && !isEventOver(eventMoment(event, nowMs).state))),
  };
}

/** A bot never sits where it would not be labeled as one, or where the players voted it out. */
export function shouldSit(v: TableView): boolean {
  return v.open && !v.closed && v.labels && !v.votedOut && !v.enoughBots && v.visitorPresent && v.mySeat === null && !v.myPending && v.freeSeats.length > 0;
}

/** The seat bot number `index` asks for: a free seat kept for a bot first. Only for a view with a free seat. */
export function botSeat(v: TableView, index: number): number {
  return v.freeSeats.find((s) => v.keptSeats.includes(s)) ?? (v.freeSeats[index % v.freeSeats.length] as number);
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
  // The server leaves a house bot's short stack where it is, so the bot frees the seat itself.
  if (v.shortStack) return true;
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

/** The bots of one process start this far apart: the server takes 10 sign-ins a minute from one address, and this makes 9 at most. */
export const START_STAGGER_MS = 7_000;

/** Starts bot number `i` after `i` gaps. The returned function drops the starts still waiting. */
export function startStaggered(bots: readonly { start(): void }[]): () => void {
  const timers = bots.map((bot, i) => setTimeout(() => bot.start(), i * START_STAGGER_MS));
  return () => timers.forEach((timer) => clearTimeout(timer));
}
