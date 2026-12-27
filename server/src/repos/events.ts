// The stored events and tournament results (PLAN §3.18). Needs a database only: the game server reads them, and the
// operator's dashboard plans, moves and calls off through its own connection. Every time is given by the caller.
import {
  CLOSE_LEADS_MS,
  DEFAULT_CLOSE_CHOICE,
  DEFAULT_LEVEL_MINUTES,
  DEFAULT_MIN_PLAYERS,
  ENDED_KEPT_MS,
  EVENT_NAME_MAX,
  LEAST_MIN_PLAYERS,
  LEVEL_MINUTES,
  MOST_MIN_PLAYERS,
  START_GRACE_MS,
  TOURNAMENT_TABLES,
  type CloseChoice,
  type EventKind,
  type EventView,
  type ResultReason,
  type TournamentResultView,
} from "@telcoinpoker/shared";
import type { Db } from "../db/types";

export type EventRefusal = "BAD_EVENT" | "TABLE_BUSY" | "TOO_LATE" | "NOT_FOUND";

/** A change the rules of §3.18 do not allow. The message is for the operator. */
export class EventRefused extends Error {
  constructor(
    readonly code: EventRefusal,
    message: string,
  ) {
    super(message);
    this.name = "EventRefused";
  }
}

export interface PlanInput {
  table: number;
  kind: EventKind;
  name: string;
  startsAtMs: number;
  /** Kind `open` only; one hour before when absent. */
  closes?: CloseChoice;
  /** Kind `tournament` only, both. */
  levelMinutes?: number;
  minPlayers?: number;
  createdBy: string;
}

export interface MoveInput {
  startsAtMs: number;
  /** Ignored for a tournament, whose table is closed from the planning on. */
  closes: CloseChoice;
}

export interface ResultInput {
  address: string;
  place: number;
  reason: ResultReason;
  chipsWei: bigint;
  atMs: number;
}

/** A player who was seated when the tournament started. */
export interface Entrant {
  address: string;
  seat: number;
  /** At the start of the hand `handId`, or the start stack before any. */
  stack: bigint;
  /** What that hand's settlement leaves; null before the first. */
  stackAfter: bigint | null;
  handId: string | null;
  removed: boolean;
  /** True once a result row names their place. */
  placed: boolean;
}

export interface TournamentRecord {
  event: EventView;
  entrants: Entrant[];
}

export interface HandStacks {
  address: string;
  stack: bigint;
  stackAfter: bigint;
}

const UNIQUE_VIOLATION = "23505";
const CALLED_OFF_TOO_FEW = "Not enough players.";
const COLUMNS = "id, table_id, kind, name, starts_at, closes_at, level_minutes, min_players, created_at, called_off_at, call_off_reason, started_at, finished_at";

type Time = Date | string;
interface RawEvent {
  id: number;
  table_id: number;
  kind: EventKind;
  name: string;
  starts_at: Time;
  closes_at: Time;
  level_minutes: number | null;
  min_players: number | null;
  created_at: Time;
  called_off_at: Time | null;
  call_off_reason: string | null;
  started_at: Time | null;
  finished_at: Time | null;
}
interface RawResult {
  event_id: number;
  username: string | null;
  place: number;
  reason: ResultReason;
  chips: string;
  at: Time;
}

const ms = (time: Time): number => new Date(time).getTime();
const msOrNull = (time: Time | null): number | null => (time === null ? null : ms(time));

function toView(row: RawEvent, results: TournamentResultView[]): EventView {
  return {
    id: row.id,
    table: row.table_id,
    kind: row.kind,
    name: row.name,
    startsAtMs: ms(row.starts_at),
    closesAtMs: ms(row.closes_at),
    createdAtMs: ms(row.created_at),
    startedAtMs: msOrNull(row.started_at),
    finishedAtMs: msOrNull(row.finished_at),
    calledOffAtMs: msOrNull(row.called_off_at),
    callOffReason: row.call_off_reason,
    levelMinutes: row.level_minutes,
    minPlayers: row.min_players,
    winner: results.find((r) => r.place === 1)?.username || null,
    results,
  };
}

function closesAt(kind: EventKind, choice: CloseChoice, startsAtMs: number, nowMs: number): number {
  const lead = kind === "open" ? CLOSE_LEADS_MS[choice] : null;
  return lead === null ? nowMs : startsAtMs - lead;
}

function checkTime(startsAtMs: number, nowMs: number): void {
  if (!Number.isSafeInteger(startsAtMs) || startsAtMs <= nowMs) throw new EventRefused("BAD_EVENT", "The time must be ahead.");
}

function checkPlan(input: PlanInput, nowMs: number): { name: string; levelMinutes: number | null; minPlayers: number | null } {
  const bad = (message: string): never => {
    throw new EventRefused("BAD_EVENT", message);
  };
  const name = input.name.trim();
  // Counted in characters, as the database counts them.
  if (name === "" || [...name].length > EVENT_NAME_MAX) bad(`The name takes 1 to ${EVENT_NAME_MAX} characters.`);
  checkTime(input.startsAtMs, nowMs);
  const tournament = input.kind === "tournament";
  if (TOURNAMENT_TABLES.includes(input.table) !== tournament) {
    bad(`Tournaments are played on tables ${TOURNAMENT_TABLES.join(" and ")}, and those take nothing else.`);
  }
  if (!tournament) return { name, levelMinutes: null, minPlayers: null };
  const levelMinutes = input.levelMinutes ?? DEFAULT_LEVEL_MINUTES;
  const minPlayers = input.minPlayers ?? DEFAULT_MIN_PLAYERS;
  if (!(LEVEL_MINUTES as readonly number[]).includes(levelMinutes)) bad(`The blinds double every ${LEVEL_MINUTES.join(", ")} minutes.`);
  if (!Number.isInteger(minPlayers) || minPlayers < LEAST_MIN_PLAYERS || minPlayers > MOST_MIN_PLAYERS) {
    bad(`The least number of players is ${LEAST_MIN_PLAYERS} to ${MOST_MIN_PLAYERS}.`);
  }
  return { name, levelMinutes, minPlayers };
}

/** Writes down what the clock has already decided, so that such an event no longer holds its table. */
async function settlePast(tx: Db, nowMs: number): Promise<void> {
  const open = "finished_at is null and called_off_at is null";
  await tx.query(`update table_events set finished_at = starts_at where kind = 'open' and starts_at <= $1 and ${open}`, [new Date(nowMs)]);
  await tx.query(
    `update table_events set called_off_at = starts_at + $2::int * interval '1 millisecond', call_off_reason = $3
     where kind = 'tournament' and started_at is null and starts_at <= $1 and ${open}`,
    [new Date(nowMs - START_GRACE_MS), START_GRACE_MS, CALLED_OFF_TOO_FEW],
  );
}

export function eventsRepo(db: Db) {
  async function one(from: Db, id: number): Promise<EventView> {
    const rows = await from.query<RawEvent>(`select ${COLUMNS} from table_events where id = $1`, [id]);
    if (!rows[0]) throw new EventRefused("NOT_FOUND", "There is no such event.");
    return toView(rows[0], []);
  }

  /** Changes one event that `where` still allows. */
  async function change(from: Db, id: number, set: string, where: string, params: unknown[]): Promise<boolean> {
    const rows = await from.query(
      `update table_events set ${set} where id = $1 and finished_at is null and called_off_at is null and ${where} returning id`,
      [id, ...params],
    );
    return rows.length === 1;
  }

  async function refuseLate(id: number): Promise<never> {
    await one(db, id);
    throw new EventRefused("TOO_LATE", "That event can no longer be changed.");
  }

  return {
    /** What is ahead or running, and what ended or was called off in the last 24 hours, by start time. */
    async list(nowMs: number): Promise<EventView[]> {
      const rows = await db.query<RawEvent>(
        `select ${COLUMNS} from table_events
         where finished_at > $1 or called_off_at > $1
            or (finished_at is null and called_off_at is null and (started_at is not null or starts_at > $1))
         order by starts_at, id`,
        [new Date(nowMs - ENDED_KEPT_MS)],
      );
      if (rows.length === 0) return [];
      const results = await db.query<RawResult>(
        `select r.event_id, p.username, r.place, r.reason, r.chips::text as chips, r.at
         from tournament_results r left join players p on p.address = r.address
         where r.event_id = any($1::int[]) order by r.place, r.at`,
        [rows.map((r) => r.id)],
      );
      return rows.map((row) =>
        toView(
          // An opening's finished_at only frees its table for the next one: to a reader it is open for its 24 hours.
          row.kind === "open" ? { ...row, finished_at: null } : row,
          results
            .filter((r) => r.event_id === row.id)
            .map((r) => ({ place: r.place, username: r.username ?? "", reason: r.reason, chips: r.chips, atMs: ms(r.at) })),
        ),
      );
    },

    async plan(input: PlanInput, nowMs: number): Promise<EventView> {
      const checked = checkPlan(input, nowMs);
      try {
        return await db.transaction(async (tx) => {
          await settlePast(tx, nowMs);
          const rows = await tx.query<RawEvent>(
            `insert into table_events (table_id, kind, name, starts_at, closes_at, level_minutes, min_players, created_by, created_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${COLUMNS}`,
            [
              input.table,
              input.kind,
              checked.name,
              new Date(input.startsAtMs),
              new Date(closesAt(input.kind, input.closes ?? DEFAULT_CLOSE_CHOICE, input.startsAtMs, nowMs)),
              checked.levelMinutes,
              checked.minPlayers,
              input.createdBy,
              new Date(nowMs),
            ],
          );
          return toView(rows[0] as RawEvent, []);
        });
      } catch (error) {
        // The index decides a race; there is no pre-check.
        if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
        throw new EventRefused("TABLE_BUSY", "That table already has an event.");
      }
    },

    /** Until the event's time. */
    async move(id: number, input: MoveInput, nowMs: number): Promise<EventView> {
      checkTime(input.startsAtMs, nowMs);
      const before = await one(db, id);
      const closes = before.kind === "open" ? closesAt("open", input.closes, input.startsAtMs, nowMs) : before.closesAtMs;
      const moved = await change(db, id, "starts_at = $2, closes_at = $3", "started_at is null and starts_at > $4", [
        new Date(input.startsAtMs),
        new Date(closes),
        new Date(nowMs),
      ]);
      return moved ? one(db, id) : refuseLate(id);
    },

    /** Until an opening's time; a tournament until its first hand. */
    async callOff(id: number, reason: string, nowMs: number): Promise<EventView> {
      const done = await change(db, id, "called_off_at = $2, call_off_reason = $3", "started_at is null and (kind = 'tournament' or starts_at > $2)", [
        new Date(nowMs),
        reason,
      ]);
      return done ? one(db, id) : refuseLate(id);
    },

    /** The table's tournament that is neither finished nor called off, with its entrants; null when there is none. */
    async tournament(table: number): Promise<TournamentRecord | null> {
      const rows = await db.query<RawEvent>(
        `select ${COLUMNS} from table_events where table_id = $1 and kind = 'tournament' and finished_at is null and called_off_at is null`,
        [table],
      );
      const row = rows[0];
      if (!row) return null;
      const entrants = await db.query<{ address: string; seat: number; stack: string; stack_after: string | null; hand_id: string | null; removed: boolean; placed: boolean }>(
        `select e.address, e.seat, e.stack::text as stack, e.stack_after::text as stack_after, e.hand_id, e.removed, r.address is not null as placed
         from tournament_entrants e left join tournament_results r on r.event_id = e.event_id and r.address = e.address
         where e.event_id = $1 order by e.address`,
        [row.id],
      );
      return {
        event: toView(row, []),
        entrants: entrants.map((e) => ({
          address: e.address,
          seat: e.seat,
          stack: BigInt(e.stack),
          stackAfter: e.stack_after === null ? null : BigInt(e.stack_after),
          handId: e.hand_id,
          removed: e.removed,
          placed: e.placed,
        })),
      };
    },

    /** Marks the start and writes the entrants in one transaction. False when it had already started or is over. */
    async startTournament(id: number, entrants: readonly { address: string; seat: number; stack: bigint }[], atMs: number): Promise<boolean> {
      return db.transaction(async (tx) => {
        if (!(await change(tx, id, "started_at = $2", "started_at is null", [new Date(atMs)]))) return false;
        for (const e of entrants) {
          await tx.query("insert into tournament_entrants (event_id, address, seat, stack) values ($1, $2, $3, $4)", [id, e.address.toLowerCase(), e.seat, e.stack.toString()]);
        }
        return true;
      });
    },

    /** What one hand does to the entrants' stacks. Writing a hand again changes nothing, and hand ids only grow: a write that
     *  lands late never replaces a later hand's. */
    async noteHand(id: number, handId: string, rows: readonly HandStacks[]): Promise<void> {
      await db.transaction(async (tx) => {
        for (const r of rows) {
          await tx.query(
            `update tournament_entrants set hand_id = $3::text, stack = $4, stack_after = $5
             where event_id = $1 and address = $2 and (hand_id is null or hand_id::numeric <= ($3::text)::numeric)`,
            [id, r.address.toLowerCase(), handId, r.stack.toString(), r.stackAfter.toString()],
          );
        }
      });
    },

    async noteRemoved(id: number, address: string, removed: boolean): Promise<void> {
      await db.query("update tournament_entrants set removed = $3 where event_id = $1 and address = $2", [id, address.toLowerCase(), removed]);
    },

    /** False when it had already started or is over. */
    markStarted: (id: number, atMs: number): Promise<boolean> => change(db, id, "started_at = $2", "started_at is null", [new Date(atMs)]),

    markFinished: (id: number, atMs: number): Promise<boolean> => change(db, id, "finished_at = $2", "true", [new Date(atMs)]),

    /** Writing a player again replaces their row. */
    async writeResults(eventId: number, results: readonly ResultInput[]): Promise<void> {
      await db.transaction(async (tx) => {
        for (const r of results) {
          await tx.query(
            `insert into tournament_results (event_id, address, place, reason, chips, at) values ($1, $2, $3, $4, $5, $6)
             on conflict (event_id, address) do update set place = excluded.place, reason = excluded.reason, chips = excluded.chips, at = excluded.at`,
            [eventId, r.address.toLowerCase(), r.place, r.reason, r.chipsWei.toString(), new Date(r.atMs)],
          );
        }
      });
    },
  };
}

export type EventsRepo = ReturnType<typeof eventsRepo>;
