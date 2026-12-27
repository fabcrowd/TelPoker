// The loop of one table: loads the chain state, opens hands while two or more seats can play, relays buy-ins and
// leaves in arrival order, sweeps rake, and halts on any disagreement with the chain. One hand at a time runs in
// HandPlay; this class owns everything between hands.
import {
  Phase,
  TOURNAMENT_TABLES,
  type ClientActionMessage,
  type ClientBuyInMessage,
  type ClientCastVoteMessage,
  type ClientClaimSeatMessage,
  type ClientHostActMessage,
  type HostActView,
  type ClientLeaveMessage,
  type ClientShowCardsMessage,
  type ClientSeedMessage,
  type ClientStartVoteMessage,
  type EventView,
  type HandResultView,
  type PendingView,
  type PublicSeatView,
  type PublicTableState,
  type ServerMessage,
  type TableRulesView,
  type TableStatus,
  type VotesView,
} from "@telcoinpoker/shared";
import type { Address } from "viem";
import { HandPlay, OK, refuse, RESYNC_MAX_RETRIES, type HandContext, type MissingSeat, type Reply, type SeatTurns } from "./handPlay";
import type { RandomSource } from "./dealer";
import { dueAtMs, SupersededError, sendTimeGated } from "./timeGate";
import type { TxTimings } from "./txTimings";
import { entryRefusal } from "./schedule";
import { BotKeeps, CLAIM_BLOCKED, SeatClaims, type SeatClaim } from "./seatClaims";
import { SeatHolds } from "./seatHolds";
import { Tournament, TOURNAMENT_ONLY, type TournamentHost, type TournamentStore } from "./tournament";
import { TableVotes, type MotionFacts, type Voter } from "./votes";
import {
  CHOICE_GAPS,
  DEFAULT_LOOP_OPTIONS,
  CallRevertedError,
  HaltedError,
  safeReason,
  type Blinds,
  type BuyInCall,
  type ChainAdapter,
  type ChainSeat,
  type Identity,
  type IdentityResolver,
  type LeaveCall,
  type LoopOptions,
  type OnChainTableConfig,
  type SettledHandSink,
  type TableSink,
} from "./types";

export interface HandIdGenerator {
  next(): bigint;
}

/** Unique across restarts: the wall clock in milliseconds, bumped by one when two ids would collide. */
export function createHandIdGenerator(now: () => number = Date.now): HandIdGenerator {
  let last = 0n;
  return {
    next(): bigint {
      const t = BigInt(now());
      last = t > last ? t : last + 1n;
      return last;
    },
  };
}

export interface LoopLogger {
  /** Without it the per-hand timing line goes to `warn`. */
  info?(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface TableLoopDeps {
  table: number;
  chain: ChainAdapter;
  sink: TableSink;
  identity: IdentityResolver;
  handIds: HandIdGenerator;
  options?: Partial<LoopOptions>;
  random?: RandomSource;
  now?: () => number;
  /** Where the relayer records its transactions; one line per settled hand is logged from it. */
  timings?: TxTimings;
  logger?: LoopLogger;
  /** Told about every settled hand, for the statistics. */
  recorder?: SettledHandSink;
  /** Lower-case addresses of this table's house bots. Read by the public state only. */
  houseBots?: ReadonlySet<string>;
  /** The table's scheduled event that is ahead or running (PLAN 3.18), from the server's copy of the events. */
  event?: () => EventView | null;
  /** The stored tournaments. Used by a table made for them (TOURNAMENT_TABLES), which takes nobody without it. */
  tournaments?: TournamentStore;
  /** The number people know a replacement table by (TABLE_NUMBERS); the state carries it when it is not the id. */
  number?: number;
}

interface PendingItem extends PendingView {
  owner: Address;
}

const lower = (a: string): string => a.toLowerCase();
/** The way out that never needs the relayer: players can always leave from their own wallet. */
const LEAVE_FROM_WALLET = "Leave from your own wallet: open Table menu, If the table stops, Leave from my wallet.";
const HALTED_LEAVE_MESSAGE = `This table is halted. ${LEAVE_FROM_WALLET}`;
const MAX_PENDING_PER_TABLE = 64;
const PENDING_POLL_MS = 20;
/** How often the wait for show or muck looks whether it is over. */
const CHOICE_POLL_MS = 50;
/** Buy-ins and claims that may wait for their turn: one per seat of the contract's largest table (9), more than a full table can seat. */
const MAX_QUEUED_JOINS = 9;
const STILL_HANDLING_MESSAGE = "Your earlier request is still being handled.";
/** An owner whose relayed buy-ins or leaves revert this often within the window is refused more: each revert costs the relayer gas and holds the table. */
const MAX_REVERTS_PER_OWNER = 2;
const REVERT_WINDOW_MS = 10 * 60_000;
/** What a buy-in and a claim answer to such an owner. */
const REVERT_LIMITED_MESSAGE = "Too many of your requests were refused by the chain. Try again later.";
/** How long a stopping table waits for the players of its running hand. */
export const STOP_HAND_GRACE_MS = 15_000;
/** A seat that timed out on every turn it had, this many hands running, is removed before the next hand opens. */
export const MAX_TIMED_OUT_HANDS = 2;
/** Long enough for a player who comes back the next day, short enough that the list stays small. */
export const MISSED_REMOVAL_MS = 24 * 60 * 60_000;
/** The contract's MIN_BIG_BLINDS: raised blinds leave the largest buy-in worth at least this many big blinds. */
const MIN_BIG_BLINDS = 20n;
/** New blinds the chain refuses are tried again at once this often (a lagging node still shows the last hand open), then after a pause. */
const BLINDS_TRIES = 4;
const BLINDS_PAUSE_MS = 30_000;
/** A refused removeSeat of a seat still held is tried this often in all (a lagging node still shows the last hand open). */
const REMOVE_TRIES = 4;
/** How many house bots are wanted while a person is at the table, until the players vote otherwise. */
const BOTS_AT_START = 2;

/**
 * Per seat, the consecutive hands in which it had a turn, every turn timed out and it sent no signed action in time. A hand without
 * a turn for the seat changes nothing. Kept in memory only: after a server restart every seat starts from zero.
 */
export class TimeoutStreaks {
  readonly #streaks = new Map<number, { owner: Address; hands: number }>();

  /** Counts one settled hand. */
  record(turns: readonly SeatTurns[]): void {
    for (const { seat, owner, acted } of turns) {
      const streak = this.#streaks.get(seat);
      const before = streak !== undefined && lower(streak.owner) === lower(owner) ? streak.hands : 0;
      if (acted) this.#streaks.delete(seat);
      else this.#streaks.set(seat, { owner, hands: before + 1 });
    }
  }

  /** Forgets every seat its owner no longer holds. */
  retain(seats: Iterable<ChainSeat>): void {
    const owners = new Map([...seats].map((s) => [s.seat, lower(s.owner)]));
    for (const [seat, { owner }] of this.#streaks) if (owners.get(seat) !== lower(owner)) this.#streaks.delete(seat);
  }

  forget(seat: number): void {
    this.#streaks.delete(seat);
  }

  due(): MissingSeat[] {
    return [...this.#streaks].filter(([, s]) => s.hands >= MAX_TIMED_OUT_HANDS).map(([seat, s]) => ({ seat, owner: s.owner }));
  }
}

export class TableLoop {
  readonly table: number;
  readonly #chain: ChainAdapter;
  readonly #sink: TableSink;
  readonly #resolveIdentity: IdentityResolver;
  readonly #handIds: HandIdGenerator;
  readonly #options: LoopOptions;
  readonly #random: RandomSource | undefined;
  readonly #now: () => number;
  readonly #timings: TxTimings | undefined;
  readonly #log: LoopLogger | undefined;
  readonly #recorder: SettledHandSink | undefined;
  readonly #houseBots: ReadonlySet<string>;
  readonly #event: () => EventView | null;
  readonly #tournamentTable: boolean;
  readonly #tournament: Tournament | null;
  readonly #number: number | undefined;

  #config: OnChainTableConfig | null = null;
  #seats = new Map<number, ChainSeat>();
  #names = new Map<string, Identity>();
  #pending: PendingItem[] = [];
  /** Owner (lower case) to the times, by the injected clock, of its reverted relayed requests inside the window. */
  #reverts = new Map<string, number[]>();
  readonly #timeouts = new TimeoutStreaks();
  /** Owner (lower case) to the reason of the latest removal it had no connection to hear. */
  readonly #missedRemovals = new Map<string, { message: string; atMs: number }>();
  /** Seat to its owner and the time this process first saw that owner in it. */
  #seenSeated = new Map<number, { owner: Address; at: number }>();
  readonly #votes: TableVotes;
  /** Seats kept for players who ran out of chips or claimed them from a bot. */
  readonly #seatHolds: SeatHolds;
  /** House bots' seats people have asked for, until the next gap between two hands. */
  readonly #claims: SeatClaims;
  /** House bots (lower case) the players voted out whose seat is still to be removed. Nobody is banned. */
  readonly #votedOut = new Set<string>();
  /** How many house bots the players want; null for the start value, which also returns once no person and no bot is left. */
  #botTarget: number | null = null;
  /** Bots (lower case) whose buy-in was relayed and whose seat has not been read back yet. A failed buy-in also takes its bot out. */
  readonly #botsComing = new Set<string>();
  /** Seats the players voted a bot into, until it buys in. */
  readonly #botKeeps: BotKeeps;
  /** The level still to be set: one more after a passed vote, 0 once no person was seated. Kept until it is on the chain. */
  #agreedLevel: number | null = null;
  /** What the host did last, for the line everybody sees. */
  #hostLine: HostActView | null = null;
  #nextHostAct = 1;
  /** The level the chain has; null when this table's contract cannot change its blinds. */
  #blindLevel: number | null = null;
  /** The last change this process made: a read from a node that has not seen it yet must not bring the old blinds back. */
  #blindsSet: Blinds | null = null;
  #blindsRetryAt = 0;
  /** While an earlier process's open hand is waited out: the estimate of its end, for the page. */
  #recoveringUntilMs: number | null = null;
  #play: HandPlay | null = null;
  #status: TableStatus = "starting";
  #haltReason: string | null = null;
  #lastResult: HandResultView | null = null;
  /** Seat to the owner who held it in the hand of `#lastResult`; empty after a void. */
  #lastOwners = new Map<number, Address>();
  /** The latest a shown card may hold the next hand back until. */
  #showUntilMs = 0;
  #handsPlayed = 0;
  #rakedSinceSweep = 0;
  #unswept = 0n;
  #unclaimed = 0n;
  #stopping = false;
  #run: Promise<void> = Promise.resolve();
  #queue: Promise<unknown> = Promise.resolve();
  /** Owners (lower case) with a request of that kind not yet answered. */
  readonly #unanswered = { buyIn: new Set<string>(), leave: new Set<string>(), claim: new Set<string>() };
  /** Buy-ins and claims now waiting or running in the queue. */
  #queuedJoins = 0;
  /** Identity re-reads, one at a time, so an older read cannot overwrite a newer one. */
  #refreshes: Promise<unknown> = Promise.resolve();
  /** Ends when every buy-in and leave relayed so far has its receipt (or failed) and the seats were read again. */
  #relayed: Promise<void> = Promise.resolve();
  #wake: (() => void) | null = null;
  #endGap: (() => void) | null = null;
  /** No openHand before this time: the last settle plus the hand gap. */
  #openNotBeforeMs = 0;
  /** While a choice to show or muck is open, no openHand before this time either. */
  #choiceUntilMs = 0;
  /** Owners (lower case) who mucked their hand of `#lastResult`. Kept here only: the public state does not say it. */
  readonly #mucked = new Set<string>();
  #nextPendingId = 1;

  constructor(deps: TableLoopDeps) {
    this.table = deps.table;
    this.#chain = deps.chain;
    this.#sink = deps.sink;
    this.#resolveIdentity = deps.identity;
    this.#handIds = deps.handIds;
    this.#options = { ...DEFAULT_LOOP_OPTIONS, ...deps.options };
    this.#random = deps.random;
    this.#now = deps.now ?? Date.now;
    this.#timings = deps.timings;
    this.#log = deps.logger;
    this.#recorder = deps.recorder;
    this.#houseBots = deps.houseBots ?? new Set();
    this.#event = deps.event ?? (() => null);
    this.#number = deps.number === deps.table ? undefined : deps.number;
    this.#tournamentTable = TOURNAMENT_TABLES.includes(deps.table);
    this.#tournament = this.#tournamentTable && deps.tournaments ? new Tournament(deps.table, deps.tournaments, this.#tournamentHost()) : null;
    this.#votes = new TableVotes({ now: this.#now, changed: () => this.#publish(), passed: (facts) => this.#agreed(facts) });
    this.#seatHolds = new SeatHolds({ ms: this.#options.seatHoldMs, now: this.#now, changed: () => this.#publish() });
    this.#claims = new SeatClaims({ now: this.#now });
    this.#botKeeps = new BotKeeps({ now: this.#now, changed: () => this.#publish() });
  }

  // ------------------------------------------------------------------ lifecycle

  /** Loads the table from the chain, then runs the loop in the background. */
  async start(): Promise<void> {
    await this.#reload();
    // So that a restarted table knows at once whether it takes anybody.
    await this.#tournament?.read();
    // After a restart the bots that already sit stay wanted.
    if (this.#botsHere() > BOTS_AT_START) {
      this.#botTarget = this.#botsHere();
      this.#publish();
    }
    this.#run = this.#main();
  }

  /**
   * No new hand opens; the running hand finishes, or is left open on the chain once `handGraceMs` is over; leaves asked for
   * before the stop are sent and every relayed request is waited for (the caller bounds the wait); unswept rake is swept and
   * hand fees are claimed once.
   */
  async stop(handGraceMs = STOP_HAND_GRACE_MS): Promise<void> {
    this.#stopping = true;
    this.#votes.cancel();
    this.#dropClaims();
    this.#endGap?.();
    this.#poke();
    const grace = setTimeout(() => this.#play?.abandon(), handGraceMs);
    await this.#run;
    clearTimeout(grace);
    // A tournament hand's stacks that the database did not take yet.
    await this.#tournament?.flush();
    if (!this.#halted()) {
      // The queue first: a leave still in it is relayed by its turn. Nothing new enters it once the table is stopping.
      await this.#queue;
      await this.#relayed;
    }
    if (!this.#halted()) {
      try {
        await this.#sweep();
      } catch (error) {
        this.#halt(error);
      }
    }
    if (this.#status !== "halted") this.#status = "stopped";
    this.#seatHolds.clear();
    this.#botKeeps.clear();
    this.#publish();
  }

  /** A client of an owner connected or changed: look again at whether a hand can open. */
  clientOnline(): void {
    this.#poke();
  }

  get status(): TableStatus {
    return this.#status;
  }

  /** The relayer this table shares with the others halted, at whichever table: nothing can be sent for this one either. */
  relayerHalted(reason: string): void {
    if (!this.#stopping) this.#halt(new HaltedError(reason));
  }

  rules(): TableRulesView {
    const c = this.#config as OnChainTableConfig;
    return {
      smallBlind: c.smallBlind.toString(),
      bigBlind: c.bigBlind.toString(),
      minBuyIn: c.minBuyIn.toString(),
      maxBuyIn: c.maxBuyIn.toString(),
      maxSeats: c.maxSeats,
      rakeBps: c.rakeBps,
      rakeCap: c.rakeCap.toString(),
      actionSeconds: c.actTimeout,
      handFee: c.handFee.toString(),
      actTimeout: c.actTimeout,
      seedTimeout: c.seedTimeout,
      settleTimeout: c.settleTimeout,
    };
  }

  // ------------------------------------------------------------------ views

  state(): PublicTableState {
    const overlays = this.#play?.overlays() ?? new Map();
    const tabled = this.#play?.tabled();
    const seats: PublicSeatView[] = [...this.#seats.values()]
      .sort((a, b) => a.seat - b.seat)
      .map((s) => {
        const o = overlays.get(s.seat);
        const identity = this.#names.get(lower(s.owner));
        const hole = tabled?.get(s.seat);
        return {
          seat: s.seat,
          username: identity?.username ?? `Seat ${s.seat}`,
          country: identity?.country ?? "",
          portrait: identity?.portrait ?? null,
          stack: (o?.stack ?? s.stack).toString(),
          leaving: s.leaving,
          // A voted-out bot goes between hands: the chain's flag does not say so, and the page must not offer the vote again.
          ...(this.#votedOut.has(lower(s.owner)) ? { votedOut: true as const } : {}),
          inHand: o !== undefined,
          folded: o?.folded ?? false,
          allIn: o?.allIn ?? false,
          streetBet: (o?.streetBet ?? 0n).toString(),
          committed: (o?.committed ?? 0n).toString(),
          bot: this.isBot(s.owner),
          ...(hole === undefined ? {} : { hole: [hole[0], hole[1]] as [number, number] }),
        };
      });
    return {
      table: this.table,
      ...(this.#number === undefined ? {} : { number: this.#number }),
      status: this.#status,
      haltReason: this.#haltReason,
      rules: this.rules(),
      houseBots: this.#botsWanted(),
      bots: { max: this.#houseBots.size, wanted: this.#botsWanted(), seats: this.#keptSeats() },
      seats,
      pending: this.#pending.map(({ owner: _owner, ...view }) => view),
      // Always sent, also when empty: its presence tells the page that this table service holds seats.
      holds: this.#seatHolds.view(),
      // Always sent too: its presence tells the page that this table service takes claims.
      claims: this.#claims.view(),
      hand: this.#play?.publicView() ?? null,
      lastResult: this.#lastResult,
      handsPlayed: this.#handsPlayed,
      ...(this.#recoveringUntilMs !== null && this.#status === "running" ? { recovering: { untilMs: this.#recoveringUntilMs } } : {}),
      // A tournament table offers no votes: its blinds go by the tournament's clock alone (PLAN §3.18).
      ...(this.#tournamentTable ? {} : { votes: this.#votesView() }),
      event: this.#event(),
    };
  }

  /** The events were read and differ from before: the page hears of it at once. */
  eventChanged(): void {
    this.#publish();
  }

  /** Why the table's event keeps newcomers out now (PLAN 3.18); null when they may come in. A tournament table has its own rule. */
  #eventRefusal(): string | null {
    if (!this.#tournamentTable) return entryRefusal(this.#event(), this.#now());
    return this.#tournament === null ? TOURNAMENT_ONLY : this.#tournament.refusal();
  }

  /** As #eventRefusal for a buy-in, which may also be the top-up of a player whose seat is held after running out of chips. */
  #buyInRefusal(owner: Address, seat: number, amount: bigint): string | null {
    // No top-up and no bot in a tournament, and one stack for everybody.
    if (this.#tournamentTable) {
      if (this.isBot(owner)) return "There are no house bots in a tournament.";
      return this.#tournament === null ? TOURNAMENT_ONLY : this.#tournament.buyInRefusal(amount);
    }
    const why = this.#eventRefusal();
    if (why === null || this.#event()?.kind !== "open" || !this.#seatHolds.has(owner) || this.#seatHolds.blocks(seat, owner)) return why;
    // A claimant's hold is a newcomer's.
    return this.#seatHolds.view().some((h) => h.seat === seat && h.claim !== true) ? null : why;
  }

  /**
   * Re-reads a player's identity after a profile change and publishes it when the player sits here. It stays outside the
   * request queue, which an openHand or a removal can hold for seconds, and it moves no money and no seat.
   */
  refreshIdentity(owner: Address): Promise<void> {
    const run = this.#refreshes.then(async () => {
      // One more try, because a failed read leaves the old value on the seat until another patch or a restart.
      const found = await this.#resolveIdentity(owner).catch(() => this.#resolveIdentity(owner));
      if (found === null) return;
      const before = this.#names.get(lower(owner));
      this.#names.set(lower(owner), found);
      const changed =
        before?.username !== found.username || before?.country !== found.country || (before?.portrait ?? null) !== (found.portrait ?? null);
      if (changed && [...this.#seats.values()].some((s) => lower(s.owner) === lower(owner))) this.#publish();
    });
    this.#refreshes = run.catch(() => undefined);
    return run;
  }

  /** Whether this address is one of this table's house bots. */
  isBot(owner: Address): boolean {
    return this.#houseBots.has(lower(owner));
  }

  /** What a connection needs on connect or reconnect: the public state, plus its own hole cards and open seed request. */
  replayFor(owner: Address | null): ServerMessage[] {
    if (this.#config === null) return [];
    const out: ServerMessage[] = [{ type: "state", state: this.state() }];
    if (owner !== null && this.#play !== null) out.push(...this.#play.replayFor(owner));
    return out;
  }

  #publish(): void {
    if (this.#config !== null) this.#sink.publish(this.table, { type: "state", state: this.state() });
  }

  // ------------------------------------------------------------------ inbound

  submitSeed(owner: Address, msg: ClientSeedMessage): Promise<Reply> {
    return this.#play === null ? Promise.resolve(refuse("STALE", "No hand is open.")) : this.#play.submitSeed(owner, msg);
  }

  submitAction(owner: Address, msg: ClientActionMessage): Promise<Reply> {
    return this.#play === null ? Promise.resolve(refuse("STALE", "No hand is open.")) : this.#play.submitAction(owner, msg);
  }

  async requestBuyIn(owner: Address, msg: ClientBuyInMessage): Promise<Reply> {
    const closed = this.#closedReply();
    if (closed !== null) return closed;
    return this.#oneAtATime("buyIn", owner, () => this.#buyIn(owner, msg));
  }

  async #buyIn(owner: Address, msg: ClientBuyInMessage): Promise<Reply> {
    const identity = await this.#identityOf(owner);
    if (identity === null) return refuse("NO_PROFILE", "Claim a username before you sit down.");
    return this.#serialJoin(async () => {
      const closedInQueue = this.#closedReply();
      if (closedInQueue !== null) return closedInQueue;
      const notOpen = this.#buyInRefusal(owner, msg.seat, BigInt(msg.amount));
      if (notOpen !== null) return refuse("REJECTED", notOpen);
      if (this.#revertLimited(owner)) return refuse("RATE_LIMITED", REVERT_LIMITED_MESSAGE);
      const config = this.#config as OnChainTableConfig;
      const amount = BigInt(msg.amount);
      if (msg.seat >= config.maxSeats) return refuse("REJECTED", "No such seat.");
      if (amount < config.minBuyIn || amount > config.maxBuyIn) return refuse("REJECTED", "The buy-in is outside the table's range.");
      if (this.#seatTaken(msg.seat)) return refuse("REJECTED", "That seat is taken.");
      // A claimed seat can come free on its own (a bust, a vote, an idle bot) before the claim step holds it.
      const claim = this.#claims.onSeat(msg.seat);
      if (claim !== undefined && lower(claim.owner) !== lower(owner)) return refuse("REJECTED", "Someone asked for that seat.");
      if (this.#seatHolds.blocks(msg.seat, owner)) return refuse("REJECTED", "That seat is held for its player for a minute.");
      if (this.#holds(owner)) return refuse("REJECTED", "You already have a seat or a request at this table.");
      const forBots = this.#botSeatRefusal(owner, msg.seat);
      if (forBots !== null) return refuse("REJECTED", forBots);
      if (this.#pending.length >= MAX_PENDING_PER_TABLE) return refuse("RATE_LIMITED", "Too many requests are queued.");
      const call: BuyInCall = {
        kind: "buyIn",
        player: owner,
        table: this.table,
        seat: msg.seat,
        amount,
        nonce: BigInt(msg.nonce),
        deadline: BigInt(msg.deadline),
        signature: msg.signature,
      };
      const early = this.#deadlineProblem(msg.deadline);
      if (early !== null) return refuse("REJECTED", early);
      const why = await this.#chain.simulate(call);
      if (why !== null) return refuse("REJECTED", `The chain would refuse that buy-in: ${why}`);
      // The stop may have begun during the simulation: no money comes in after it.
      const closedMeanwhile = this.#closedReply();
      if (closedMeanwhile !== null) return closedMeanwhile;
      // The table may also have closed for new players meanwhile.
      const closedForNew = this.#buyInRefusal(owner, msg.seat, amount);
      if (closedForNew !== null) return refuse("REJECTED", closedForNew);
      const item = this.#addPending({ kind: "buyIn", owner, seat: msg.seat, amount: amount.toString(), username: identity.username });
      if (this.isBot(owner)) this.#botsComing.add(lower(owner));
      this.#relay(item, this.#chain.buyIn(call));
      return OK;
    });
  }

  async requestLeave(owner: Address, msg: ClientLeaveMessage): Promise<Reply> {
    const closed = this.#closedReply(true);
    if (closed !== null) return closed;
    return this.#oneAtATime("leave", owner, () => this.#leave(owner, msg));
  }

  /** No ceiling on how many owners' leaves wait: players can always get out. */
  #leave(owner: Address, msg: ClientLeaveMessage): Promise<Reply> {
    return this.#serial(async () => {
      // Only a halt refuses here. A leave asked for before a stop is still sent, and stop() waits for it: players can always get out.
      if (this.#halted()) return refuse("HALTED", HALTED_LEAVE_MESSAGE);
      // Safe to refuse: requestLeaveDirect from the player's own wallet never goes through the server.
      if (this.#revertLimited(owner)) return refuse("RATE_LIMITED", `Too many of your requests were refused by the chain. ${LEAVE_FROM_WALLET}`);
      const seat = [...this.#seats.values()].find((s) => lower(s.owner) === lower(owner));
      if (seat === undefined) return refuse("NOT_SEATED", "You have no seat at this table.");
      if (seat.leaving || this.#pending.some((p) => p.kind === "leave" && lower(p.owner) === lower(owner))) {
        return refuse("REJECTED", "You are already leaving.");
      }
      const early = this.#deadlineProblem(msg.deadline);
      if (early !== null) return refuse("REJECTED", early);
      const call: LeaveCall = {
        kind: "leave",
        player: owner,
        table: this.table,
        nonce: BigInt(msg.nonce),
        deadline: BigInt(msg.deadline),
        signature: msg.signature,
      };
      const why = await this.#chain.simulate(call);
      if (why !== null) return refuse("REJECTED", `The chain would refuse that leave: ${why}`);
      const username = this.#names.get(lower(owner))?.username ?? `Seat ${seat.seat}`;
      const item = this.#addPending({ kind: "leave", owner, seat: seat.seat, amount: null, username });
      this.#relay(item, this.#chain.requestLeave(call));
      return OK;
    });
  }

  /** Asks for a house bot's seat at a full table. The bot is removed and the seat held between two hands (#applyClaims). */
  async requestClaim(owner: Address, msg: ClientClaimSeatMessage): Promise<Reply> {
    const closed = this.#closedReply();
    if (closed !== null) return closed;
    if (this.isBot(owner)) return refuse("REJECTED", "A house bot cannot take a seat from a bot.");
    if (this.#tournamentTable) return refuse("REJECTED", "There are no house bots in a tournament.");
    return this.#oneAtATime("claim", owner, () => this.#claim(owner, msg));
  }

  async #claim(owner: Address, msg: ClientClaimSeatMessage): Promise<Reply> {
    // Read before any wait: a releaseSeat that arrives while the claim is checked takes it back.
    const epoch = this.#claims.epoch(owner);
    const identity = await this.#identityOf(owner);
    if (identity === null) return refuse("NO_PROFILE", "Claim a username before you sit down.");
    return this.#serialJoin(async () => {
      const early = this.#closedReply();
      if (early !== null) return early;
      // Its buy-in would be refused after the bot had gone.
      if (this.#revertLimited(owner)) return refuse("RATE_LIMITED", REVERT_LIMITED_MESSAGE);
      const why = this.#eventRefusal() ?? this.#claimRefusal(owner, msg.seat) ?? (await this.#claimProblem(owner));
      if (why !== null) return refuse("REJECTED", why);
      const closedMeanwhile = this.#closedReply();
      if (closedMeanwhile !== null) return closedMeanwhile;
      const closedForNew = this.#eventRefusal();
      if (closedForNew !== null) return refuse("REJECTED", closedForNew);
      if (this.#claims.add(msg.seat, owner, identity.username, epoch, msg.claimId) !== null) {
        this.#publish();
        this.#poke();
      }
      return OK;
    });
  }

  /** What the table itself says against a claim; what the chain says is #claimProblem. */
  #claimRefusal(owner: Address, seat: number): string | null {
    const { maxSeats } = this.#config as OnChainTableConfig;
    if (seat >= maxSeats) return "No such seat.";
    if (this.#holds(owner)) return "You already have a seat or a request at this table.";
    if (this.#claims.of(owner) !== undefined) return "You already asked for a seat at this table.";
    // A new hold would take the place of the one the owner has, and a bot would have gone for nothing.
    if (this.#seatHolds.has(owner)) return "A seat is held for you. Sit there.";
    if (this.#freeSeat() !== undefined) return "A seat is free at this table. Sit there.";
    if ([...this.#seats.values()].some((s) => this.#askedToLeave(s.seat, s.owner))) return "A seat frees up after this hand.";
    const bot = this.#seats.get(seat);
    if (bot === undefined || !this.isBot(bot.owner)) return "There is no bot in that seat.";
    if (this.#claims.onSeat(seat) !== undefined) return "Someone else already asked for that seat.";
    if (this.#claims.removedLately(owner)) return "You took a bot's seat here a moment ago. Try again in a few minutes.";
    return null;
  }

  /** The first seat nobody sits in, is on the way to, has held or has claimed. */
  #freeSeat(own?: SeatClaim): number | undefined {
    const { maxSeats } = this.#config as OnChainTableConfig;
    return Array.from({ length: maxSeats }, (_, i) => i).find((i) => this.#isFree(i, own));
  }

  /** `own` is the claim being applied, which does not count against its own seat. */
  #isFree(seat: number, own?: SeatClaim): boolean {
    const claim = this.#claims.onSeat(seat);
    const held = this.#seatHolds.view().some((h) => h.seat === seat) || this.#keptSeats().includes(seat);
    return !this.#seatTaken(seat) && !held && (claim === undefined || claim === own);
  }

  // ------------------------------------------------------------------ house bots

  /** The seats people have: taken, being bought into, or held for them. */
  #peopleSeats(): Set<number> {
    return new Set([
      ...[...this.#seats.values()].filter((s) => !this.isBot(s.owner)).map((s) => s.seat),
      ...this.#pending.flatMap((p) => (p.kind === "buyIn" && !p.bot && p.seat !== null ? [p.seat] : [])),
      ...this.#seatHolds.view().map((h) => h.seat),
    ]);
  }

  /** The bots seated or on their way, those voted out not counted. */
  #botsHere(): number {
    const here = [...this.#seats.values()].filter((s) => this.isBot(s.owner)).map((s) => lower(s.owner));
    return [...new Set([...here, ...this.#botsComing])].filter((bot) => !this.#votedOut.has(bot)).length;
  }

  /**
   * How many bots should be seated while a person is at the table: the stored wish, as far as the table's bots and the seats people
   * leave allow. With no person and no bot left, the players' votes are forgotten.
   */
  #botsWanted(): number {
    const people = this.#peopleSeats().size;
    if (people === 0) {
      this.#botKeeps.clear();
      if (this.#botsComing.size === 0 && ![...this.#seats.values()].some((s) => this.isBot(s.owner))) this.#botTarget = null;
    }
    const max = this.#houseBots.size;
    const { maxSeats } = this.#config as OnChainTableConfig;
    return Math.max(0, Math.min(this.#botTarget ?? BOTS_AT_START, max, maxSeats - people));
  }

  /**
   * The seats still kept for a bot: none that is taken, and no more of them than bots still to come. A seat whose buy-in is on its way
   * is not listed, and is kept again when the chain refuses that buy-in.
   */
  #keptSeats(): number[] {
    const coming = this.#botsWanted() - this.#botsHere();
    const buying = (seat: number): boolean => this.#pending.some((p) => p.kind === "buyIn" && p.seat === seat);
    return this.#botKeeps.trim(coming, (seat) => this.#seats.has(seat), buying);
  }

  /** What the wanted number of bots and the kept seats say against a buy-in. */
  #botSeatRefusal(owner: Address, seat: number): string | null {
    const kept = this.#keptSeats();
    if (!this.isBot(owner)) return kept.includes(seat) ? "That seat is kept for a bot." : null;
    const open = this.#botsWanted() - this.#botsHere();
    if (open <= 0) return "No more house bots are wanted at this table.";
    return !kept.includes(seat) && open <= kept.length ? "The open place for a bot is at the seat kept for it." : null;
  }

  #addBotRefusal(seat: number | undefined): string | null {
    const max = this.#houseBots.size;
    const { maxSeats } = this.#config as OnChainTableConfig;
    if (max === 0 || this.#tournamentTable) return "This table is for players only.";
    const notOpen = this.#eventRefusal();
    if (notOpen !== null) return notOpen;
    const wanted = this.#botsWanted();
    if (wanted >= max) return "Every bot of this table is already at the table or on its way.";
    if (seat !== undefined && seat >= maxSeats) return "No such seat.";
    if (seat !== undefined && !this.#isFree(seat)) return "That seat is not free.";
    return wanted < maxSeats - this.#peopleSeats().size && this.#freeSeat() !== undefined ? null : "No seat is free.";
  }

  /** A passed vote for one more bot. False when the table has no room for it any more. */
  #addBot(seat: number | undefined): boolean {
    // The last free seat may have gone, or the table closed, while the vote ran: then nothing changes.
    if (this.#freeSeat() === undefined || this.#eventRefusal() !== null) return false;
    // Somebody may have taken the named seat: then the bot takes any other.
    const keep = seat !== undefined && this.#isFree(seat);
    this.#botTarget = this.#botsWanted() + 1;
    if (keep) this.#botKeeps.add(seat);
    return true;
  }

  /** A read that fails refuses the claim; it must not halt the table. */
  async #claimProblem(owner: Address): Promise<string | null> {
    try {
      const why = await this.#chain.claimBlocker(owner, (this.#config as OnChainTableConfig).minBuyIn);
      return why === null ? null : CLAIM_BLOCKED[why];
    } catch (error) {
      this.#log?.warn({ table: this.table, reason: safeReason(error) }, "checking a claim failed");
      return "Your claim could not be checked. Try again.";
    }
  }

  /** Between hands only, after the votes. Each claim is one turn of the request queue, so no request lands inside its removal. */
  async #applyClaims(): Promise<void> {
    for (const claim of this.#claims.all()) {
      if (this.#stopping || this.#halted()) return;
      await this.#serial(() => this.#applyClaim(claim));
    }
  }

  async #applyClaim(claim: SeatClaim): Promise<void> {
    // A leave or buy-in relayed before this may still be on its way and changes who sits where.
    while (this.#pending.length > 0 && !this.#stopping) await this.#sleep(PENDING_POLL_MS);
    // Cancelled, or the table is closing: asked again after every wait.
    const gone = (): boolean => this.#stopping || this.#halted() || !this.#claims.has(claim);
    if (gone()) return;
    await this.#reload();
    const { seat, owner, username, claimId } = claim;
    const mine = this.#seats.get(seat);
    if (mine !== undefined && lower(mine.owner) === lower(owner)) {
      this.#claims.drop(claim);
      return this.#publish();
    }
    // A claim made before the table closed for new players takes nobody's seat afterwards.
    const problem =
      this.#eventRefusal() ??
      (!this.#sink.isOnline(owner)
        ? "You were offline when your seat came free."
        : this.#holds(owner)
          ? "You already have a seat or a request at this table."
          : await this.#claimProblem(owner));
    if (gone()) return;
    if (problem !== null) return this.#refuseClaim(claim, problem);
    // The claimed seat itself when a vote or an idle removal got there first, else one that came free since the claim was made.
    let target = this.#isFree(seat, claim) ? seat : this.#freeSeat(claim);
    if (target === undefined) {
      const holder = this.#seats.get(seat);
      if (holder === undefined || !this.isBot(holder.owner)) return this.#refuseClaim(claim, "That seat was taken.");
      if (await this.#removeSeat(holder, "A player took this seat.")) this.#claims.noteRemoval(owner);
      this.#timeouts.forget(seat);
      this.#seats.delete(seat);
      // Cancelled or stopped while it was on its way: the seat is held for nobody.
      if (gone()) return this.#reload();
      target = seat;
    }
    // The hold exists before anything publishes the seat as free.
    this.#claims.drop(claim);
    this.#seatHolds.add(target, owner, username, true, claimId);
    await this.#reload();
  }

  #refuseClaim(claim: SeatClaim, why: string): void {
    this.#claims.drop(claim);
    this.#tell(claim.owner, why);
    this.#publish();
  }

  #dropClaims(): void {
    for (const { owner } of this.#claims.clear()) this.#tell(owner, "The table stopped before your seat was free.");
  }

  /** A message that cannot be delivered changes nothing else. */
  #tell(owner: Address, message: string): void {
    try {
      this.#sink.sendTo(owner, { type: "error", code: "REJECTED", message, table: this.table });
    } catch (error) {
      this.#log?.warn({ table: this.table, reason: safeReason(error) }, "telling a claimant failed");
    }
  }

  /** Turns cards of the last settled hand face up. Folded and mucked hands stay down unless their player asks for this. No card named: the player mucks. */
  showCards(owner: Address, msg: ClientShowCardsMessage): Reply {
    const result = this.#lastResult;
    const muck = !msg.cards[0] && !msg.cards[1];
    // A muck about another hand says nothing the table needs, and needs no answer.
    if (result === null || result.voided || result.handId !== msg.handId) return muck ? OK : refuse("STALE", "That hand is over. Its cards stay mucked.");
    const row = result.seats.find((s) => lower(this.#lastOwners.get(s.seat) ?? "") === lower(owner));
    if (row === undefined || row.hole === null) return refuse("NOT_SEATED", "You were not dealt into that hand.");
    if (muck) {
      this.#mucked.add(lower(owner));
      return OK;
    }
    const before = row.shown ?? [false, false];
    const shown: [boolean, boolean] = [before[0] || msg.cards[0], before[1] || msg.cards[1]];
    if (shown[0] === before[0] && shown[1] === before[1]) return OK;
    this.#lastResult = { ...result, seats: result.seats.map((s) => (s === row ? { ...s, shown } : s)) };
    // The table gets time to read them, but nobody can hold the next hand back for longer than this. A card shown while its
    // player could still choose stays up its whole time, so the cap counts from the end of the choice.
    const now = this.#now();
    const chosen = !row.folded && !this.#mucked.has(lower(owner)) && now < this.#choiceUntilMs;
    const cap = chosen ? Math.max(this.#showUntilMs, this.#choiceUntilMs + this.#options.showCardsMs) : this.#showUntilMs;
    this.#openNotBeforeMs = Math.max(this.#openNotBeforeMs, Math.min(now + this.#options.showCardsMs, cap));
    this.#publish();
    return OK;
  }

  // ------------------------------------------------------------------ the host

  /** The one place that says whether the host may act at this table now: a tournament or a closed table refuses here. */
  #hostClosed(): Reply | null {
    if (this.#tournamentTable) return refuse("REJECTED", "The host does not act at a tournament table.");
    return this.#closedReply();
  }

  /**
   * What a passed vote does, at once and without one, by the same paths: between two hands, with the contract's limits. The hub has
   * checked the admin pass. It ends a running vote. It touches no person's seat, chips or cards, and no hand in play.
   */
  hostAct(host: Address, { act }: ClientHostActMessage): Reply {
    const closed = this.#hostClosed();
    if (closed !== null) return closed;
    let bot: ChainSeat | null = null;
    if (act.kind === "removeBot") {
      const seat = this.#seats.get(act.seat);
      const why = this.#removeBotRefusal(seat);
      if (seat === undefined || why !== null) return refuse("REJECTED", why ?? "There is no bot in that seat.");
      bot = seat;
      this.#removeBot(seat.owner);
    } else if (act.kind === "addBot") {
      // With nobody there the wish is forgotten at once and no bot sits.
      if (this.#peopleSeats().size === 0) return refuse("REJECTED", "Bots join when a person sits down.");
      const why = this.#addBotRefusal(act.seat);
      if (why !== null) return refuse("REJECTED", why);
      this.#addBot(act.seat);
    } else {
      const why = this.#setHostBlinds(act.kind, act.level);
      if (why !== null) return refuse("REJECTED", why);
    }
    const endedVote = this.#votes.view().open !== null;
    this.#votes.cancel();
    const name = bot === null ? null : this.#voter(bot).username;
    this.#hostLine = { id: `${this.#now()}-${this.#nextHostAct++}`, act: act.kind, bot: name, ...(endedVote ? { endedVote } : {}) };
    const line = { table: this.table, host, act: act.kind, bot: name };
    if (this.#log?.info !== undefined) this.#log.info(line, "host action");
    else this.#log?.warn(line, "host action");
    this.#publish();
    this.#poke();
    return OK;
  }

  /** Null once the new level is wanted; the main loop sets it on the chain between two hands. */
  #setHostBlinds(kind: "raiseBlinds" | "lowerBlinds" | "resetBlinds", seen: number): string | null {
    const level = this.#nextLevel();
    if (level === null) return "The blinds of this table cannot change.";
    // Another level is agreed or in force than the host saw: a second press, or another host's, changes nothing.
    if (seen !== level) return "The blinds have just changed.";
    // The blinds go back to the start level whenever no person is seated (#reload), so a change would not last.
    if (![...this.#seats.values()].some((s) => !this.isBot(s.owner))) return "Nobody is seated, so the blinds stay at the start level.";
    if (kind === "raiseBlinds" && !this.#canDouble()) return "The blinds are at their highest.";
    if (kind !== "raiseBlinds" && level === 0) return "The blinds are already at the start level.";
    this.#agreedLevel = kind === "raiseBlinds" ? level + 1 : kind === "lowerBlinds" ? level - 1 : 0;
    this.#blindsRetryAt = 0;
    return null;
  }

  /** The level in force with the next hand; null when the blinds cannot change. */
  #nextLevel(): number | null {
    return this.#blindLevel === null ? null : (this.#agreedLevel ?? this.#blindLevel);
  }

  #canDouble(): boolean {
    const level = this.#nextLevel();
    if (level === null) return false;
    return this.#blindsAt(level + 1).bigBlind * MIN_BIG_BLINDS <= (this.#config as OnChainTableConfig).maxBuyIn;
  }

  /** The blinds of a level, from the ones in force. */
  #blindsAt(level: number): { smallBlind: bigint; bigBlind: bigint } {
    const c = this.#config as OnChainTableConfig;
    const up = level - (this.#blindLevel ?? 0);
    const at = (blind: bigint): bigint => (up >= 0 ? blind << BigInt(up) : blind >> BigInt(-up));
    return { smallBlind: at(c.smallBlind), bigBlind: at(c.bigBlind) };
  }

  // ------------------------------------------------------------------ votes

  startVote(owner: Address, msg: ClientStartVoteMessage): Reply {
    const closed = this.#closedReply();
    if (closed !== null) return closed;
    const starter = this.#people().find((s) => lower(s.owner) === lower(owner));
    if (starter === undefined) return refuse("NOT_SEATED", "Only people seated at this table can vote.");
    if (this.#tournamentTable) return refuse("REJECTED", "Votes are off at a tournament table.");
    const { motion } = msg;
    let bot: Voter | null = null;
    if (motion.kind === "removeBot") {
      const seat = this.#seats.get(motion.seat);
      const why = this.#removeBotRefusal(seat);
      if (seat === undefined || why !== null) return refuse("REJECTED", why ?? "There is no bot in that seat.");
      bot = this.#voter(seat);
    } else if (motion.kind === "addBot") {
      const why = this.#addBotRefusal(motion.seat);
      if (why !== null) return refuse("REJECTED", why);
    } else {
      const blinds = this.#votesView().blinds;
      if (blinds === "agreed") return refuse("REJECTED", "The players already agreed on higher blinds.");
      if (blinds !== "open") return refuse("REJECTED", "The blinds of this table cannot go higher.");
    }
    const roll = this.#people().filter((s) => this.#sink.isOnline(s.owner) || s === starter);
    return this.#votes.start(this.#voter(starter), { motion, bot }, roll.map((s) => this.#voter(s)));
  }

  castVote(owner: Address, msg: ClientCastVoteMessage): Reply {
    return this.#closedReply() ?? this.#votes.cast(owner, msg.voteId, msg.yes);
  }

  /** The seats that vote: held by a person who is not on the way out. */
  #people(): ChainSeat[] {
    return [...this.#seats.values()].filter((s) => !s.leaving && !this.isBot(s.owner));
  }

  #voter({ seat, owner }: ChainSeat): Voter {
    return { owner, username: this.#names.get(lower(owner))?.username ?? `Seat ${seat}` };
  }

  #votesView(): VotesView {
    const level = this.#nextLevel();
    const blinds = this.#blindLevel === null ? "fixed" : (this.#agreedLevel ?? 0) > this.#blindLevel ? "agreed" : this.#canDouble() ? "open" : "max";
    // What a raise brings: the level already agreed, else one above the level of the next hand.
    const raised = this.#blindsAt(blinds === "agreed" ? (level as number) : (level ?? 0) + 1);
    const next = { smallBlind: raised.smallBlind.toString(), bigBlind: raised.bigBlind.toString() };
    const view = this.#votes.view();
    const { last } = view;
    const late = view.open === null ? [] : this.#people().map((s) => this.#voter(s).username).filter((name) => !view.open!.voters.includes(name));
    const open = view.open === null ? null : { ...view.open, ...(late.length === 0 ? {} : { late }), ...(view.open.motion.kind === "raiseBlinds" ? { blinds: next } : {}) };
    const waits = this.#votes.waits();
    // An add vote travels in its own fields, which an older page does not read (VotesView).
    const addOpen = open?.motion.kind === "addBot" ? open : null;
    const addLast = last?.motion.kind === "addBot" ? last : null;
    return {
      open: addOpen === null ? open : null,
      last: addLast === null ? last : null,
      ...(addOpen === null ? {} : { addOpen }),
      ...(addLast === null ? {} : { addLast }),
      blinds,
      nextBlinds: blinds === "open" || blinds === "agreed" ? next : null,
      botsOut: [],
      ...(level === null ? {} : { level, canDouble: this.#canDouble() }),
      ...(waits.length === 0 ? {} : { waits }),
      ...(this.#hostLine === null ? {} : { hostAct: this.#hostLine }),
    };
  }

  #removeBotRefusal(seat: ChainSeat | undefined): string | null {
    if (seat === undefined || !this.isBot(seat.owner)) return "There is no bot in that seat.";
    return seat.leaving || this.#votedOut.has(lower(seat.owner)) ? "That bot is already leaving." : null;
  }

  /** One bot fewer is wanted, and this one is removed between two hands. */
  #removeBot(owner: Address): void {
    this.#botTarget = Math.max(0, this.#botsWanted() - 1);
    this.#votedOut.add(lower(owner));
  }

  /** A vote passed. The main loop carries it out as soon as no hand is open. */
  #agreed({ motion, bot }: MotionFacts): boolean {
    let done = true;
    if (bot !== null) this.#removeBot(bot.owner);
    else if (motion.kind === "addBot") done = this.#addBot(motion.seat);
    // From the level of the next hand: a change the host made that is still to be set is not overwritten.
    else if (this.#canDouble()) this.#agreedLevel = (this.#nextLevel() as number) + 1;
    else done = false;
    this.#poke();
    return done;
  }

  #votedOutSeats(): ChainSeat[] {
    return [...this.#seats.values()].filter((s) => !s.leaving && this.#votedOut.has(lower(s.owner)));
  }

  /** True when a passed vote, or the end of the last person's stay, still has to reach the chain. */
  #votesDue(): boolean {
    return this.#votedOutSeats().length > 0 || this.#levelDue() !== null;
  }

  #levelDue(): number | null {
    if (this.#blindLevel === null || this.#now() < this.#blindsRetryAt) return null;
    // A tournament table's level comes from its clock, not from a vote; after a delay it jumps to the right one.
    const wanted = this.#tournament === null ? this.#agreedLevel : this.#tournament.level(this.#blindLevel);
    return wanted === this.#blindLevel ? null : wanted;
  }

  /** Between hands only. */
  async #applyVotes(): Promise<void> {
    await this.#removeBetweenHands(() => this.#votedOutSeats(), "The players voted this bot out.");
    for (let tries = 1; !this.#stopping && !this.#halted(); tries++) {
      const level = this.#levelDue();
      if (level === null) return;
      const set = await this.#chain.setBlindLevel(this.table, level);
      if (set !== null) {
        this.#blindsSet = set;
        if (this.#agreedLevel === level) this.#agreedLevel = null;
        return this.#reload();
      }
      if (tries === BLINDS_TRIES) {
        this.#blindsRetryAt = this.#now() + BLINDS_PAUSE_MS;
        this.#log?.warn({ table: this.table, level }, "the chain refuses new blinds for this table; trying again later");
        return;
      }
      await this.#waitUntil(this.#now() + this.#options.tooEarlyRetryMs);
    }
  }

  #tournamentHost(): TournamentHost {
    return {
      now: () => this.#now(),
      seats: () => [...this.#seats.values()],
      config: () => this.#config as OnChainTableConfig,
      isOnline: (owner) => this.#sink.isOnline(owner),
      offlineSince: (owner) => this.#sink.offlineSince(owner),
      voided: async (handId) => (await this.#chain.handStatus(handId)).phase === Phase.Voided,
      settledSince: (after, sinceMs) => this.#chain.settledSince(this.table, after, sinceMs),
      close: async (due, reason) => {
        await this.#removeBetweenHands(() => [...this.#seats.values()].filter(due), reason);
      },
      serial: (fn) =>
        this.#serial(async () => {
          while (this.#pending.length > 0 && !this.#stopping) await this.#sleep(PENDING_POLL_MS);
          if (this.#stopping || this.#halted()) return;
          await this.#reload();
          await fn();
        }),
      warn: (obj, msg) => this.#log?.warn({ table: this.table, ...obj }, msg),
    };
  }

  /** Seats of the operator's own accounts, for the public table list only. */
  staffSeats(): Set<number> {
    return new Set([...this.#seats.values()].filter((s) => this.#names.get(lower(s.owner))?.staff === true).map((s) => s.seat));
  }

  #closedReply(leaving = false): Reply | null {
    if (this.#status === "halted") return refuse("HALTED", leaving ? HALTED_LEAVE_MESSAGE : "This table is halted.");
    if (this.#stopping || this.#status === "stopped") return refuse("REJECTED", leaving ? `This table is stopping. ${LEAVE_FROM_WALLET}` : "This table is stopping.");
    return null;
  }

  #deadlineProblem(deadline: number): string | null {
    const min = this.#options.minDeadlineSeconds;
    return deadline < this.#now() / 1000 + min ? `The deadline must be at least ${min} seconds ahead.` : null;
  }

  #seatTaken(seat: number): boolean {
    // A seat of the open hand stays taken until the hand is over here too: a reload after the settle may already show a
    // busted player's seat as free, before its hold exists.
    return this.#seats.has(seat) || this.#play?.overlays().has(seat) === true || this.#pending.some((p) => p.kind === "buyIn" && p.seat === seat);
  }

  releaseSeat(owner: Address): Reply {
    // Not queued: it has to reach a claim whose removeSeat the queue is waiting for.
    if (this.#claims.cancel(owner)) this.#publish();
    this.#seatHolds.release(owner);
    return OK;
  }

  #holdSeat(seat: number, owner: Address): void {
    // A player who asked to leave wants out, and a bot has its own way back.
    if (!this.#askedToLeave(seat, owner) && !this.isBot(owner)) this.#seatHolds.add(seat, owner, this.#names.get(lower(owner))?.username ?? `Seat ${seat}`);
  }

  #askedToLeave(seat: number, owner: Address): boolean {
    return this.#pending.some((p) => p.kind === "leave" && lower(p.owner) === lower(owner)) || this.#seats.get(seat)?.leaving === true;
  }

  /** Between hands: a stack too short to be dealt in goes to its owner's lobby balance, and the seat is held. */
  async #removeDust(): Promise<void> {
    const fee = (this.#config as OnChainTableConfig).handFee;
    const due = (): ChainSeat[] => [...this.#seats.values()].filter((s) => !this.isBot(s.owner) && s.stack > 0n && s.stack <= fee);
    await this.#removeBetweenHands(due, null);
  }

  #holds(owner: Address): boolean {
    return (
      [...this.#seats.values()].some((s) => lower(s.owner) === lower(owner)) ||
      this.#pending.some((p) => p.kind === "buyIn" && lower(p.owner) === lower(owner))
    );
  }

  /** Requests are handled one at a time so they reach the relayer in arrival order. */
  #serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /**
   * A repeat is refused before any await, so one owner cannot fill the queue faster than the chain answers. Each kind counts by
   * itself: a waiting buy-in never blocks the same owner's leave.
   */
  async #oneAtATime(kind: "buyIn" | "leave" | "claim", owner: Address, request: () => Promise<Reply>): Promise<Reply> {
    const unanswered = this.#unanswered[kind];
    const who = lower(owner);
    if (unanswered.has(who)) return refuse("RATE_LIMITED", STILL_HANDLING_MESSAGE);
    unanswered.add(who);
    try {
      return await request();
    } finally {
      unanswered.delete(who);
    }
  }

  /** #serial for what brings money or a seat in, with a ceiling: many owners must not hold the next hand back without end. */
  async #serialJoin(fn: () => Promise<Reply>): Promise<Reply> {
    if (this.#queuedJoins >= MAX_QUEUED_JOINS) return refuse("RATE_LIMITED", "Too many requests are queued.");
    this.#queuedJoins += 1;
    try {
      return await this.#serial(fn);
    } finally {
      this.#queuedJoins -= 1;
    }
  }

  #addPending(input: Omit<PendingItem, "id" | "bot">): PendingItem {
    const item: PendingItem = { id: String(this.#nextPendingId++), ...input, bot: this.isBot(input.owner) };
    this.#pending.push(item);
    this.#publish();
    return item;
  }

  #noteRevert(owner: Address): void {
    const now = this.#now();
    const times = [...(this.#reverts.get(lower(owner)) ?? []), now].filter((at) => now - at < REVERT_WINDOW_MS);
    this.#reverts.set(lower(owner), times);
  }

  /** True when this owner's requests reverted too often lately. Entries whose window has passed are dropped. */
  #revertLimited(owner: Address): boolean {
    const now = this.#now();
    for (const [who, times] of this.#reverts) {
      const live = times.filter((at) => now - at < REVERT_WINDOW_MS);
      if (live.length === 0) this.#reverts.delete(who);
      else this.#reverts.set(who, live);
    }
    return (this.#reverts.get(lower(owner))?.length ?? 0) >= MAX_REVERTS_PER_OWNER;
  }

  /** Background: the request stays pending until its transaction is included. */
  #relay(item: PendingItem, included: Promise<unknown>): void {
    const work = (async () => {
      try {
        await included;
      } catch (error) {
        this.#pending = this.#pending.filter((p) => p.id !== item.id);
        if (item.kind === "buyIn") this.#botsComing.delete(lower(item.owner));
        if (error instanceof HaltedError) {
          this.#halt(error);
          return;
        }
        if (error instanceof CallRevertedError) this.#noteRevert(item.owner);
        try {
          this.#sink.sendTo(item.owner, { type: "error", code: "REJECTED", message: safeReason(error), table: this.table });
        } catch (sendError) {
          this.#log?.warn({ table: this.table, reason: safeReason(sendError) }, "telling the owner of a failed relayed call failed");
        }
        // The request failed alone: look at the seats again, so a seat it would have taken is free and the loop goes on.
        try {
          await this.#reload();
        } catch (reloadError) {
          this.#log?.warn({ table: this.table, reason: safeReason(reloadError) }, "reload after a failed relayed call failed");
        }
        this.#poke();
        return;
      }
      this.#pending = this.#pending.filter((p) => p.id !== item.id);
      try {
        await this.#reload();
      } catch (error) {
        this.#log?.warn({ table: this.table, reason: safeReason(error) }, "reload after a relayed call failed");
      }
      if (item.kind === "buyIn") this.#seatHolds.release(item.owner);
      this.#poke();
    })();
    this.#relayed = this.#relayed.then(() => work);
  }

  // ------------------------------------------------------------------ main loop

  async #main(): Promise<void> {
    try {
      await this.#recover();
      while (!this.#stopping && this.#status !== "halted") {
        const requests = this.#nextPendingId;
        await this.#reload();
        await this.#tournament?.step();
        await this.#applyVotes();
        await this.#applyClaims();
        await this.#removeDust();
        let ready = await this.#readyToOpen();
        if (this.#tournamentTable) {
          if (ready) await this.#tournament?.start();
          ready &&= this.#tournament?.mayDeal() === true;
        }
        // The work above runs inside the gap after a settled hand; only what is left of the gap is waited for.
        const waited = await this.#waitForGap();
        // Halted is terminal: a halt during the reads above must not be overwritten by idle or running.
        if (this.#halted() || this.#stopping) break;
        // Things moved on during the gap (a leave or buy-in was relayed, a player went offline): look again.
        if (this.#votesDue() || this.#claims.all().length > 0) continue;
        if (waited && (!ready || requests !== this.#nextPendingId || !this.#seatsCanOpen())) continue;
        if (!ready) {
          this.#status = "idle";
          this.#publish();
          if (!(await this.#removeOffline())) await this.#sleep(this.#options.idlePollMs);
          continue;
        }
        this.#status = "running";
        await this.#playOne();
      }
    } catch (error) {
      this.#halt(error);
    }
  }

  /** A method, so the compiler does not narrow the status across the awaits that can halt the table. */
  #halted(): boolean {
    return this.#status === "halted";
  }

  #eligible(): ChainSeat[] {
    return [...this.#seats.values()].filter((s) => this.#canPlay(s));
  }

  /** The part of readiness that needs no chain read. */
  #seatsCanOpen(): boolean {
    // A queued buy-in or leave runs before an openHand sent now, so the seats read here may be stale by then, and an
    // openHand that finds too few seats reverts and halts the relayer. Wait until the queue is empty.
    if (this.#pending.length > 0) return false;
    const eligible = this.#eligible();
    return eligible.length >= 2 && eligible.every((s) => this.#sink.isOnline(s.owner));
  }

  async #readyToOpen(): Promise<boolean> {
    if (!this.#seatsCanOpen()) return false;
    const eligible = this.#eligible();
    const keys = await Promise.all(eligible.map((seat) => this.#chain.activeSessionKey(seat.owner)));
    for (const [i, seat] of eligible.entries()) {
      const key = keys[i];
      if (key) this.#sink.keepKey(seat.owner, key);
    }
    const keyless = eligible.filter((_, i) => keys[i] === null);
    for (const seat of keyless) {
      await this.#removeSeat(seat, "Your session key is missing or expired, so you were removed from the table. Your chips are in your lobby balance.");
    }
    // A signed-out page leaves its owner with no connection, and no hand opens with a seat offline.
    if (!this.#seatsCanOpen()) return false;
    if (keyless.length === 0) return true;
    await this.#reload();
    return this.#eligible().length >= 2;
  }

  /** The contract's rule at openHand: a seat that cannot pay the hand fee and keep a chip sits the hand out. */
  #canPlay(seat: ChainSeat): boolean {
    return !seat.leaving && seat.stack > (this.#config as OnChainTableConfig).handFee;
  }

  /** The reason of a removal the owner had no connection to hear, once; null when there is none. */
  takeMissedRemoval(owner: Address): string | null {
    this.#dropOldRemovals();
    const missed = this.#missedRemovals.get(lower(owner));
    this.#missedRemovals.delete(lower(owner));
    return missed?.message ?? null;
  }

  #dropOldRemovals(): void {
    const now = this.#now();
    for (const [owner, { atMs }] of this.#missedRemovals) if (now - atMs > MISSED_REMOVAL_MS) this.#missedRemovals.delete(owner);
  }

  #tellRemoved(owner: Address, message: string): void {
    this.#dropOldRemovals();
    if (this.#sink.isWatching(owner, this.table)) this.#sink.sendTo(owner, { type: "error", code: "REMOVED", message, table: this.table });
    else this.#missedRemovals.set(lower(owner), { message, atMs: this.#now() });
  }

  /** `reason` is told to the owner; null removes silently. False when the seat had already been given up. */
  async #removeSeat(seat: ChainSeat, reason: string | null): Promise<boolean> {
    // Noted before it is sent: a restart right after must still know that the server removed this player.
    await this.#tournament?.removing(seat.owner);
    for (let tries = 1; ; tries++) {
      try {
        await this.#chain.removeSeat(this.table, seat.seat);
        break;
      } catch (error) {
        if (!(error instanceof CallRevertedError)) throw error;
        if (!(await this.#stillHolds(seat))) {
          this.#log?.warn({ table: this.table, seat: seat.seat }, "removeSeat was refused: the seat was already given up");
          await this.#tournament?.removing(seat.owner, false);
          return false;
        }
        if (tries === REMOVE_TRIES) throw new Error(`removeSeat of seat ${seat.seat} reverted although its owner still holds it`);
        await new Promise<void>((resolve) => setTimeout(resolve, this.#options.tooEarlyRetryMs));
      }
    }
    if (reason !== null) this.#tellRemoved(seat.owner, reason);
    return true;
  }

  /** After a refused removeSeat: true when the owner still has the seat and has not asked to leave. */
  async #stillHolds({ seat, owner }: ChainSeat): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      const now = (await this.#chain.loadTable(this.table)).seats.find((s) => s.seat === seat);
      if (now === undefined || now.leaving || lower(now.owner) !== lower(owner)) return false;
      // The read may come from a node that has not seen the leave yet: only a seat that stays held is one.
      if (attempt >= RESYNC_MAX_RETRIES) return true;
      await new Promise<void>((resolve) => setTimeout(resolve, this.#options.tooEarlyRetryMs));
    }
  }

  /** Between hands: removes every seat that timed out too many hands running. */
  async #removeTimedOut(): Promise<void> {
    const due = (): ChainSeat[] => this.#timeouts.due().flatMap(({ seat }) => this.#seats.get(seat) ?? []);
    await this.#removeBetweenHands(due, "You timed out two hands in a row, so you were removed from the table. Your chips are in your lobby balance.");
  }

  /** While no hand can open: removes every seat whose player has been offline for the whole grace. True when one was due. */
  #removeOffline(): Promise<boolean> {
    const due = (): ChainSeat[] => [...this.#seats.values()].filter((s) => this.#now() - this.#offlineSince(s) >= this.#options.offlineGraceMs);
    return this.#removeBetweenHands(due, "You were offline for a minute, so you were removed from the table. Your chips are in your lobby balance.");
  }

  /**
   * The moment the player's last connection closed, but not before this process first saw the player in the seat. A player who
   * never connected since the server started counts from that first sight, so a restart gives everyone the whole grace.
   */
  #offlineSince({ seat, owner }: ChainSeat): number {
    if (this.#sink.isOnline(owner)) return Infinity;
    return Math.max(this.#sink.offlineSince(owner) ?? 0, this.#seenSeated.get(seat)?.at ?? this.#now());
  }

  /** Removes the seats `due` names, asked again before every removal. A seat that asked to leave is left alone. True when one was due. */
  async #removeBetweenHands(due: () => ChainSeat[], reason: string | null): Promise<boolean> {
    const next = (): ChainSeat | undefined => (this.#stopping || this.#halted() ? undefined : due().find((s) => !s.leaving));
    if (next() === undefined) return false;
    await this.#serial(async () => {
      // A leave relayed before this may still be queued and frees the seat.
      while (this.#pending.length > 0 && !this.#stopping) await this.#sleep(PENDING_POLL_MS);
      if (this.#stopping || this.#halted()) return;
      await this.#reload(); // drops the seats that are gone
      for (let seat = next(); seat !== undefined; seat = next()) {
        // A silent removal is the dust one: its seat is held instead.
        if ((await this.#removeSeat(seat, reason)) && reason === null) this.#holdSeat(seat.seat, seat.owner);
        this.#timeouts.forget(seat.seat);
        this.#seats.delete(seat.seat);
      }
      await this.#reload(); // shows the seats as free
    });
    return true;
  }

  async #playOne(): Promise<void> {
    const config = this.#config as OnChainTableConfig;
    const context: HandContext = {
      table: this.table,
      chain: this.#chain,
      sink: this.#sink,
      config,
      options: this.#options,
      random: this.#random,
      now: this.#now,
      isLeaving: (seat) => this.#seats.get(seat)?.leaving ?? false,
      askedToLeave: (seat, owner) => this.#askedToLeave(seat, owner),
      displayName: (owner, seat) => this.#names.get(lower(owner))?.username ?? `Seat ${seat}`,
      isBot: (owner) => this.isBot(owner),
      changed: () => this.#publish(),
      warn: (obj, msg) => this.#log?.warn({ table: this.table, ...obj }, msg),
      guardOpen: (open) =>
        this.#serial(async () => {
          // A leave or buy-in relayed after the seats were read sits ahead of openHand in the relayer's queue, and the
          // simulation runs before it is included: an openHand that then finds too few seats reverts and halts the relayer.
          while (this.#pending.length > 0 && !this.#stopping) await this.#sleep(PENDING_POLL_MS);
          if (this.#stopping) return null;
          // A tournament deals nobody in who bought a seat after its start: the next look between hands removes them.
          if (this.#tournament !== null && !this.#tournament.entrantsOnly((await this.#chain.loadTable(this.table)).seats)) return null;
          return open();
        }),
      ...(this.#tournament === null ? {} : { beforeSettle: this.#tournament.noteHand.bind(this.#tournament) }),
    };
    const play = new HandPlay(context, this.#handIds.next());
    this.#play = play;
    let outcome: Awaited<ReturnType<HandPlay["run"]>>;
    try {
      outcome = await play.run();
    } finally {
      this.#play = null;
      if (this.#status === "halted") this.#publish();
    }
    if (outcome.kind === "skipped") {
      await this.#sleep(this.#options.idlePollMs);
    } else if (outcome.kind === "abandoned") {
      this.#log?.warn({ table: this.table, handId: play.handId.toString() }, "stopped with the hand still open; it can be timed out or voided on the chain");
    } else {
      this.#lastResult = outcome.result;
      this.#lastOwners = new Map(outcome.kind === "settled" ? outcome.hand.seats.map((s) => [s.seat, s.owner]) : []);
      this.#mucked.clear();
      if (outcome.kind === "settled") {
        this.#choiceUntilMs = outcome.settledAtMs + CHOICE_GAPS * this.#options.handGapMs;
        // Before the reload, so the first state that shows the seat free also shows it held.
        // In a tournament a player without chips is out: no seat is held for them.
        if (!this.#tournamentTable) for (const { seat, owner } of outcome.busted) this.#holdSeat(seat, owner);
        // Counted from the settle, so the reload (which shows paid-out leavers), the sweep and the checks for the next hand
        // run inside the gap. Buy-ins and leaves relayed during it run on their own; the main loop waits for them before openHand.
        this.#openNotBeforeMs = outcome.settledAtMs + this.#options.handGapMs + outcome.runoutStreets * this.#options.runoutStreetMs;
        this.#showUntilMs = this.#openNotBeforeMs + this.#options.showCardsMs;
        this.#logTiming(play.handId);
        this.#handsPlayed += 1;
        this.#timeouts.record(outcome.turns);
        if (outcome.rake > 0n || (this.#config as OnChainTableConfig).handFee > 0n) this.#rakedSinceSweep += 1;
      } else {
        // The void paid and freed every seat that had asked to leave; removeSeat on such a seat would revert.
        await this.#reload();
        for (const missing of outcome.missing) {
          const seat = this.#seats.get(missing.seat);
          if (seat !== undefined && !seat.leaving && lower(seat.owner) === lower(missing.owner)) {
            await this.#removeSeat(seat, "Your seed did not arrive in time, so you were removed from the table. Your chips are in your lobby balance.");
          }
        }
      }
    }
    try {
      await this.#reload(); // publishes the result
    } finally {
      // The hand is settled on the chain whether or not that read worked.
      if (outcome.kind === "settled") this.#recorder?.record(outcome.hand);
    }
    // Before any removal, so that who went out in this hand is placed on their own.
    await this.#tournament?.step();
    await this.#removeTimedOut();
    if (this.#rakedSinceSweep >= this.#options.sweepEveryRakedHands) await this.#sweep();
  }

  #logTiming(handId: bigint): void {
    const line = this.#timings?.finish(this.table, handId);
    if (line == null || this.#log === undefined) return;
    const log = this.#log;
    if (log.info !== undefined) log.info(line, "hand timing");
    else log.warn(line, "hand timing");
  }

  /** True while a seated, connected person has not yet shown or mucked a live hand of the last result. A house bot, a folded hand and a player who is leaving hold nothing. */
  #choosing(): boolean {
    const result = this.#lastResult;
    if (result === null || result.voided) return false;
    return result.seats.some((row) => {
      if (row.folded || row.hole === null || row.shown === undefined || row.shown[0] || row.shown[1]) return false;
      const owner = this.#lastOwners.get(row.seat);
      const seat = this.#seats.get(row.seat);
      if (owner === undefined || seat === undefined || lower(seat.owner) !== lower(owner)) return false;
      return !this.isBot(owner) && !this.#mucked.has(lower(owner)) && !this.#askedToLeave(row.seat, owner) && this.#sink.isWatching(owner, this.table);
    });
  }

  /** Waits for what is left of the gap after the last settled hand, and longer while a choice is open. False when nothing was left. */
  async #waitForGap(): Promise<boolean> {
    let waited = false;
    while (!this.#stopping && !this.#halted()) {
      // Nothing tells the loop that a choice ended (a muck, a closed page, a leave), so it looks again often.
      const choosing = this.#choosing() && this.#now() < this.#choiceUntilMs;
      const until = choosing ? Math.max(this.#openNotBeforeMs, this.#choiceUntilMs) : this.#openNotBeforeMs;
      if (this.#now() >= until) break;
      waited = true;
      await this.#pauseBetweenHands(choosing ? Math.min(until - this.#now(), CHOICE_POLL_MS) : until - this.#now());
    }
    return waited;
  }

  /** Sleeps for the gap. Unlike #sleep, a poke (a client or a relayed call finishing) does not end it; only stop or a halt does. */
  #pauseBetweenHands(ms: number): Promise<void> {
    if (ms <= 0 || this.#stopping || this.#status === "halted") return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(handle);
        this.#endGap = null;
        resolve();
      };
      const handle = setTimeout(done, ms);
      this.#endGap = done;
    });
  }

  async #sweep(): Promise<void> {
    await this.#reload();
    this.#rakedSinceSweep = 0;
    // The hand fees are claimed at the same moments as the rake: never during a hand.
    const what = { rake: this.#unswept > 0n, fees: this.#unclaimed > 0n };
    if (what.rake || what.fees) await this.#chain.sweepAndClaim(this.table, what);
    await this.#reload();
  }

  /** Sleeps on our clock until `targetMs`, ending early on stop or halt. */
  async #waitUntil(targetMs: number): Promise<void> {
    while (!this.#stopping && !this.#halted() && this.#now() < targetMs) await this.#sleep(Math.min(targetMs - this.#now(), 1_000));
  }

  /** A hand left open by an earlier process cannot be finished (its seed died with it): wait it out and void it. */
  async #recover(): Promise<void> {
    let contradictions = 0;
    while (!this.#stopping) {
      const open =(await this.#chain.loadTable(this.table)).openHandId;
      if (open === 0n) {
        if (this.#recoveringUntilMs === null) return;
        this.#recoveringUntilMs = null;
        return this.#publish();
      }
      const config = this.#config as OnChainTableConfig;
      const status = await this.#chain.handStatus(open);
      if (this.#halted()) return; // a halt during the read above is terminal
      this.#status = "running";
      // Deadlines are on the chain's clock, which stands still while no transaction waits: wait on ours, then send.
      const margin = (): number => this.#options.timeoutMarginMs + this.#chain.clockSkewMs();
      // An estimate for the page only. A hand in betting is first timed out and then voided; further turns can add to it.
      const due = (timeout: number): number => dueAtMs(status.lastProgress, timeout, margin());
      this.#recoveringUntilMs =
        status.phase === Phase.Betting ? due(config.actTimeout) + config.settleTimeout * 1000 : due(status.phase === Phase.Opened ? config.seedTimeout : config.settleTimeout);
      this.#publish();
      // A call fits only while the hand is as it was read: someone else may have acted, timed out or voided it meanwhile.
      // NotVoidable is ambiguous (too early, or the hand is over), so a refusal re-reads the hand; a hand that moved on is
      // looked at again from the top of this loop. A hand in Betting is never voided: it is timed out.
      // A stop ends the wait before the deadline, so nothing is sent then: the hand stays open for the next start or its players.
      const unchanged = async (): Promise<boolean> => {
        const now = await this.#chain.handStatus(open);
        return !this.#stopping && now.phase === status.phase && now.lastProgress === status.lastProgress && now.actorSeat === status.actorSeat;
      };
      const gated = async <T>(send: () => Promise<T>): Promise<void> => {
        if (this.#halted() || !(await unchanged())) return;
        try {
          await sendTimeGated(send, this.#options, (ms) => this.#sleep(ms), unchanged);
        } catch (error) {
          if (!(error instanceof SupersededError)) throw error;
        }
      };
      if (status.phase === Phase.Betting) {
        const actor = status.actorSeat === null ? undefined : this.#seats.get(status.actorSeat);
        if (actor?.leaving !== true) await this.#waitUntil(dueAtMs(status.lastProgress, config.actTimeout, margin()));
        await gated(() => this.#chain.timeout(open));
      } else if (status.phase === Phase.Opened) {
        await this.#waitUntil(dueAtMs(status.lastProgress, config.seedTimeout, margin()));
        await gated(() => this.#chain.voidHand(open));
      } else if (status.phase === Phase.Blinds || status.phase === Phase.AwaitDeal || status.phase === Phase.AwaitSettle) {
        await this.#waitUntil(dueAtMs(status.lastProgress, config.settleTimeout, margin()));
        await gated(() => this.#chain.voidHand(open));
      } else {
        // The table still names a hand that is over (or not known yet): one of the two reads came from a lagging node.
        if (++contradictions > RESYNC_MAX_RETRIES) throw new Error(`hand ${open} is open on the chain in phase ${status.phase}`);
        await this.#waitUntil(this.#now() + this.#options.tooEarlyRetryMs);
      }
      await this.#reload();
    }
  }

  // ------------------------------------------------------------------ state from the chain

  async #reload(): Promise<void> {
    const loaded = await this.#chain.loadTable(this.table);
    const set = this.#blindsSet;
    this.#blindLevel = loaded.blindLevel === null ? null : (set?.level ?? loaded.blindLevel);
    this.#config = set === null ? loaded.config : { ...loaded.config, smallBlind: set.smallBlind, bigBlind: set.bigBlind };
    this.#seats = new Map(loaded.seats.map((s) => [s.seat, s]));
    // Only now: until its seat is read (this read may fail or lag), a bot must still count, or a second one would be let in.
    for (const s of loaded.seats) this.#botsComing.delete(lower(s.owner));
    this.#votes.retain(new Set(loaded.seats.filter((s) => !s.leaving).map((s) => lower(s.owner))));
    // A voted-out bot whose seat is gone has been dealt with: it may sit again when one more bot is wanted.
    for (const bot of this.#votedOut) if (!loaded.seats.some((s) => lower(s.owner) === bot)) this.#votedOut.delete(bot);
    // The table starts afresh once the last person has gone: the bots may come back, and #applyVotes puts the blinds back.
    if (!loaded.seats.some((s) => !this.isBot(s.owner))) {
      this.#agreedLevel = this.#blindLevel ? 0 : null;
    }
    this.#timeouts.retain(loaded.seats);
    this.#seenSeated = new Map(
      loaded.seats.map(({ seat, owner }) => {
        const seen = this.#seenSeated.get(seat);
        return [seat, seen !== undefined && lower(seen.owner) === lower(owner) ? seen : { owner, at: this.#now() }];
      }),
    );
    this.#unswept = loaded.unsweptRake;
    this.#unclaimed = loaded.unclaimedFees;
    await Promise.all(loaded.seats.map((s) => this.#identityOf(s.owner)));
    this.#play?.seatsChanged();
    this.#publish();
  }

  async #identityOf(owner: Address): Promise<Identity | null> {
    const cached = this.#names.get(lower(owner));
    if (cached !== undefined) return cached;
    const found = await this.#resolveIdentity(owner);
    // A refresh may have filled the entry during this read, and what it read is the newer of the two.
    const refreshed = this.#names.get(lower(owner));
    if (refreshed !== undefined) return refreshed;
    if (found !== null) this.#names.set(lower(owner), found);
    return found;
  }

  #halt(error: unknown): void {
    if (this.#status === "halted") return;
    const reason = safeReason(error);
    this.#status = "halted";
    this.#votes.cancel();
    this.#dropClaims();
    this.#botKeeps.clear();
    this.#haltReason = reason;
    this.#log?.error({ table: this.table, reason }, "table halted");
    if (!(error instanceof HaltedError)) this.#chain.halt(reason);
    this.#publish();
    this.#endGap?.();
    this.#poke();
  }

  #sleep(ms: number): Promise<void> {
    if (this.#stopping) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(handle);
        this.#wake = null;
        resolve();
      };
      const handle = setTimeout(done, ms);
      this.#wake = done;
    });
  }

  #poke(): void {
    this.#wake?.();
  }
}
