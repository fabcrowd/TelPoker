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
          row,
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
