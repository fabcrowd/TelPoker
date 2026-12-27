// The tournament of one table made for it (PLAN §3.18): who may enter, when the first hand is dealt, the clock of the
// blinds, the places and the end. Between hands only, driven by the table loop. It moves no chip: every exit is the
// loop's removeSeat to the owner's own lobby balance, or the player's own leave. What it holds is read from the events
// tables and the chain's seats, so a restart loses nothing.
import { eventMoment, tournamentStartStack } from "@telcoinpoker/shared";
import type { Address } from "viem";
import type { Entrant, EventsRepo, ResultInput, TournamentRecord } from "../repos/events";
import { safeReason, type ChainSeat, type OnChainTableConfig, type SettledStacks } from "./types";

export type TournamentStore = Pick<EventsRepo, "tournament" | "startTournament" | "noteHand" | "noteRemoved" | "writeResults" | "markFinished" | "callOff">;

export interface TournamentHost {
  now(): number;
  seats(): ChainSeat[];
  config(): OnChainTableConfig;
  isOnline(owner: Address): boolean;
  offlineSince(owner: Address): number | null;
  /** Whether the chain voided that hand. */
  voided(handId: bigint): Promise<boolean>;
  /** The table's hands the chain settled with an id above `after`, since `sinceMs`. */
  settledSince(after: bigint, sinceMs: number): Promise<SettledStacks[]>;
  /** Removes these seats to their owners' lobby balances, telling each the reason. */
  close(due: (seat: ChainSeat) => boolean, reason: string): Promise<void>;
  /** Runs `fn` with no buy-in beside it, after every relayed request was included and the seats were read. */
  serial(fn: () => Promise<void>): Promise<void>;
  warn(obj: object, msg: string): void;
}

/** 50/100 doubled six times is 3,200/6,400, the most the table's range of buy-ins allows. */
const MAX_LEVEL = 6;
/** The contract's MIN_BIG_BLINDS. */
const MIN_BIG_BLINDS = 20n;
/** How long a hand's stacks may hold up its settle, or the table between hands, when the database does not answer. A
 *  settle that waits past the contract's settle timeout can be voided, and its revert halts the relayer. */
const NOTE_LIMIT_MS = 2_000;

export const TOURNAMENT_ONLY = "This table is for tournaments. None is taking players now.";
export const STARTED_MESSAGE = "The tournament at this table has started. Nobody can enter.";
export const WON_MESSAGE = "You won the tournament. Your chips are in your lobby balance.";
export const TOO_FEW_MESSAGE = "The tournament was called off: not enough players. Your chips are in your lobby balance.";
const CALLED_OFF_MESSAGE = "No tournament is being played at this table. Your chips are in your lobby balance.";
const MOVED_MESSAGE = "The tournament was moved. Your chips are in your lobby balance.";
export const LATE_SEAT_MESSAGE = "The tournament had started before you sat down. Your chips are in your lobby balance.";
const TOO_FEW_REASON = "Not enough players.";

const lower = (a: string): string => a.toLowerCase();

interface Out {
  entrant: Entrant;
  chips: bigint;
  result: ResultInput["reason"];
  /** When they were last online; Infinity for one who still is. */
  onlineAt: number;
}

/**
 * Places for players who went out together: more chips first, then the larger stack at the hand's start; equals share the
 * better place. A started tournament has exactly one winner: when nobody is left in, the first of that order wins, ties going
 * to who was online later and then to the lower seat. Chips stay each player's own.
 */
function places(out: readonly Out[], stillIn: number, atMs: number): ResultInput[] {
  const rank = (a: Out, b: Out): number => Number(b.chips - a.chips) || Number(b.entrant.stack - a.entrant.stack);
  const toWin = (a: Out, b: Out): number =>
    rank(a, b) || (a.onlineAt === b.onlineAt ? a.entrant.seat - b.entrant.seat : a.onlineAt > b.onlineAt ? -1 : 1);
  const winner = stillIn === 0 ? [...out].sort(toWin)[0] : undefined;
  const rest = out.filter((o) => o !== winner).sort(rank);
  const first = stillIn + (winner === undefined ? 1 : 2);
  const rows = rest.map((o) => ({ address: o.entrant.address, place: first + rest.findIndex((other) => rank(other, o) === 0), reason: o.result, chipsWei: o.chips, atMs }));
  return winner === undefined ? rows : [{ address: winner.entrant.address, place: 1, reason: "won", chipsWei: winner.chips, atMs }, ...rows];
}

export class Tournament {
  /** Undefined until the first read; null when the table has no tournament to play. */
  #record: TournamentRecord | null | undefined;
  /** False after a failed read or write: no entry and no new hand until a later one works. */
  #ok = false;
  /** A hand's stacks that are not stored yet. Until they are, nothing is read or placed and no hand is dealt. */
  #unwritten: { id: number; handId: string; stacks: { address: string; stack: bigint; stackAfter: bigint }[] } | null = null;

  /** The tournament whose stored hands were checked against the chain's, so that a note lost with a process is found. */
  #checked: number | null = null;

  constructor(
    private readonly table: number,
    private readonly store: TournamentStore,
    private readonly host: TournamentHost,
  ) {}

  async read(): Promise<void> {
    await this.#stored("reading the tournament failed", async () => {
      this.#record = await this.store.tournament(this.table);
    });
  }

  /** Why nobody may take a seat now; null in the seating time of a tournament that has not started. */
  refusal(): string | null {
    if (!this.#ok || !this.#record) return TOURNAMENT_ONLY;
    const { event } = this.#record;
    if (event.startedAtMs !== null) return STARTED_MESSAGE;
    const { state } = eventMoment(event, this.host.now());
    if (state === "seating") return null;
    if (state === "called_off") return TOURNAMENT_ONLY;
    const at = new Date(event.startsAtMs).toISOString().slice(0, 16).replace("T", " ");
    return `This table is for the tournament set for ${at} UTC. Seats open ten minutes before it.`;
  }

  buyInRefusal(amount: bigint): string | null {
    const why = this.refusal();
    if (why !== null) return why;
    const stack = tournamentStartStack(this.host.config().minBuyIn);
    return amount === stack ? null : "Everybody starts a tournament with the table's smallest buy-in. Buy in with exactly that.";
  }

  /** Whether the next hand may be dealt: started, two players still in, every seat an entrant's and everything stored. */
  mayDeal(): boolean {
    const record = this.#record;
    if (!this.#ok || this.#unwritten !== null || !record || record.event.startedAtMs === null || this.#checked !== record.event.id) return false;
    return record.entrants.filter((e) => !e.placed).length >= 2 && this.entrantsOnly(this.host.seats());
  }

  /** False when the tournament has started and one of these seats is not an entrant's: a buy-in that landed late. */
  entrantsOnly(seats: readonly ChainSeat[]): boolean {
    const record = this.#record;
    if (!record || record.event.startedAtMs === null) return true;
    return seats.every((s) => record.entrants.some((e) => e.address === lower(s.owner)));
  }

  /** The blind level the chain should have now; null while that is not known. */
  level(blindLevel: number): number | null {
    if (!this.#ok || this.#record === undefined) return null;
    const event = this.#record?.event;
    if (!event || event.startedAtMs === null || event.levelMinutes === null) return 0;
    const { bigBlind, maxBuyIn } = this.host.config();
    const base = bigBlind >> BigInt(blindLevel);
    let level = Math.min(MAX_LEVEL, Math.max(0, Math.floor((this.host.now() - event.startedAtMs) / (event.levelMinutes * 60_000))));
    while (level > 0 && (base << BigInt(level)) * MIN_BIG_BLINDS > maxBuyIn) level -= 1;
    return level;
  }

  /** Between hands: calls off what cannot start, writes the places of those who are gone, and ends what has a winner. */
  async step(): Promise<void> {
    // Before the read, which would replace the figures held in memory with the older stored ones.
    if (!(await this.#write())) return;
    await this.read();
    const record = this.#record;
    if (!this.#ok || record === undefined) return;
    if (record === null) return this.host.close(() => true, CALLED_OFF_MESSAGE);
    const { event } = record;
    if (event.startedAtMs === null) {
      const { state } = eventMoment(event, this.host.now());
      if (state === "seating") return;
      if (state !== "called_off") return this.host.close(() => true, MOVED_MESSAGE);
      // Written first, so that a restart between here and the removals finds no tournament and still closes the seats.
      const written = await this.#stored("calling the tournament off failed", async () => {
        await this.store.callOff(event.id, TOO_FEW_REASON, this.host.now());
        this.#record = null;
      });
      if (written) await this.host.close(() => true, TOO_FEW_MESSAGE);
      return;
    }
    if (!this.entrantsOnly(this.host.seats())) {
      await this.host.close((s) => !record.entrants.some((e) => e.address === lower(s.owner)), LATE_SEAT_MESSAGE);
    }
    if (this.#checked !== event.id) {
      if (!(await this.#catchUp(record))) return;
      // What was just stored is read back before anybody is placed.
      return this.step();
    }
    if (!(await this.#place(record))) return;
    if (record.entrants.filter((e) => !e.placed).length <= 1) await this.#finish(record);
  }

  /** Stores the hands the chain settled after the last one stored. False while the chain or the database does not answer. */
  async #catchUp(record: TournamentRecord): Promise<boolean> {
    const { id, startedAtMs } = record.event;
    const since = startedAtMs as number;
    // Hand ids are the server's clock in milliseconds, so with nothing stored every hand of this tournament is above the start.
    const stored = record.entrants.reduce((last, e) => (e.handId !== null && BigInt(e.handId) > last ? BigInt(e.handId) : last), 0n);
    const after = stored > 0n ? stored : BigInt(since) - 1n;
    let missing: SettledStacks[] = [];
    if (!(await this.#stored("reading the settled hands failed", async () => (missing = await this.host.settledSince(after, since))))) return false;
    for (const hand of missing) {
      const stacks = hand.rows.map((r) => ({ address: lower(r.owner), stack: r.stack, stackAfter: r.stackAfter }));
      this.#unwritten = { id, handId: hand.handId.toString(), stacks };
      if (!(await this.#write())) return false;
    }
    this.#checked = id;
    return true;
  }

  /** One more try for what is not stored yet, as the process stops. */
  async flush(): Promise<void> {
    await this.#write();
  }

  /** Starts the tournament when its time has come and enough players sit and are online. */
  async start(): Promise<void> {
    const due = (): TournamentRecord | null => {
      const record = this.#record;
      if (!this.#ok || !record || record.event.startedAtMs !== null) return null;
      const now = this.host.now();
      return now >= record.event.startsAtMs && eventMoment(record.event, now).state === "seating" ? record : null;
    };
    if (due() === null) return;
    await this.host.serial(async () => {
      const record = due();
      const seats = this.host.seats();
      if (record === null || seats.length < (record.event.minPlayers ?? 0)) return;
      if (seats.some((s) => s.leaving || !this.host.isOnline(s.owner))) return;
      const at = this.host.now();
      await this.#stored("starting the tournament failed", async () => {
        await this.store.startTournament(record.event.id, seats.map((s) => ({ address: lower(s.owner), seat: s.seat, stack: s.stack })), at);
        this.#record = await this.store.tournament(this.table);
        // Started by this process: there is no hand it could have missed.
        this.#checked = record.event.id;
      });
    });
  }

  /** What the hand about to settle leaves each player. Stored first, so that a restart can tell the bust from the leaver. */
  async noteHand(handId: bigint, rows: readonly { owner: Address; stack: bigint; stackAfter: bigint }[]): Promise<void> {
    const record = this.#record;
    if (!record || record.event.startedAtMs === null) return;
    const stacks = rows.map((r) => ({ address: lower(r.owner), stack: r.stack, stackAfter: r.stackAfter }));
    this.#unwritten = { id: record.event.id, handId: handId.toString(), stacks };
    for (const row of stacks) {
      const entrant = record.entrants.find((e) => e.address === row.address);
      if (entrant) Object.assign(entrant, { handId: handId.toString(), stack: row.stack, stackAfter: row.stackAfter });
    }
    // One try inside the limit: the settle waits for this.
    await this.#write();
  }

  /** The server is about to remove this player's seat (or, with false, could not): it decides the reason of their place. */
  async removing(owner: Address, removed = true): Promise<void> {
    const record = this.#record;
    const entrant = record?.entrants.find((e) => e.address === lower(owner) && !e.placed);
    if (!record || !entrant) return;
    entrant.removed = removed;
    await this.#stored("noting a removal failed", () => this.store.noteRemoved(record.event.id, entrant.address, removed));
  }

  /** Writes what a hand left, if that is still to do, within NOTE_LIMIT_MS. False while it is not stored. */
  async #write(): Promise<boolean> {
    const note = this.#unwritten;
    if (note === null) return true;
    const written = await this.#stored("writing the stacks of a tournament hand failed", () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("the database did not answer in time")), NOTE_LIMIT_MS);
      });
      return Promise.race([this.store.noteHand(note.id, note.handId, note.stacks), limit]).finally(() => clearTimeout(timer));
    });
    if (written && this.#unwritten === note) this.#unwritten = null;
    return written;
  }

  /** Writes the place of every entrant who is gone and has none. False when that could not be done. */
  async #place(record: TournamentRecord): Promise<boolean> {
    const open = record.entrants.filter((e) => !e.placed);
    const seats = new Map(this.host.seats().map((s) => [lower(s.owner), s]));
    const voided = new Map<string, boolean>();
    const out: Out[] = [];
    for (const entrant of open) {
      let settled = false;
      if (entrant.handId !== null && entrant.stackAfter !== null) {
        const known = voided.get(entrant.handId) ?? (await this.host.voided(BigInt(entrant.handId)));
        voided.set(entrant.handId, known);
        settled = !known;
      }
      // A busted seat that a lagging node still shows is gone all the same: nobody can enter again.
      const busted = settled && entrant.stackAfter === 0n;
      if (!busted && seats.has(entrant.address)) continue;
      const chips = busted ? 0n : settled ? (entrant.stackAfter as bigint) : entrant.stack;
      const owner = entrant.address as Address;
      const onlineAt = this.host.isOnline(owner) ? Number.POSITIVE_INFINITY : (this.host.offlineSince(owner) ?? 0);
      out.push({ entrant, chips, result: busted ? "out_of_chips" : entrant.removed ? "removed" : "left", onlineAt });
    }
    if (out.length === 0) return true;
    return this.#stored("writing the places failed", async () => {
      await this.store.writeResults(record.event.id, places(out, open.length - out.length, this.host.now()));
      for (const { entrant } of out) entrant.placed = true;
    });
  }

  /** The winner's row, then their seat to the lobby balance, then the end: a restart between any two does the rest. */
  async #finish(record: TournamentRecord): Promise<void> {
    const winner = record.entrants.find((e) => !e.placed);
    if (winner) {
      const chips = this.host.seats().find((s) => lower(s.owner) === winner.address)?.stack ?? winner.stack;
      const written = await this.#stored("writing the winner failed", async () => {
        await this.store.writeResults(record.event.id, [{ address: winner.address, place: 1, reason: "won", chipsWei: chips, atMs: this.host.now() }]);
        winner.placed = true;
      });
      if (!written) return;
    }
    await this.host.close(() => true, WON_MESSAGE);
    if (this.host.seats().length > 0) return;
    await this.#stored("finishing the tournament failed", async () => {
      await this.store.markFinished(record.event.id, this.host.now());
      this.#record = null;
    });
  }

  async #stored(failure: string, run: () => Promise<unknown>): Promise<boolean> {
    try {
      await run();
      this.#ok = true;
    } catch (error) {
      this.#ok = false;
      this.host.warn({ reason: safeReason(error) }, failure);
    }
    return this.#ok;
  }
}
