// What the dashboard reads of the games (PLAN §3.18). Not eventsRepo's list, which is the public one: that drops what
// ended more than a day ago, and the dashboard keeps the last 20.
import { START_GRACE_MS, type EventKind, type EventView, type ResultReason } from "@telcoinpoker/shared";
import type { Db } from "../../db/types";

const PAST_SHOWN = 20;

interface Row {
  id: number;
  table_id: number;
  kind: EventKind;
  name: string;
  starts_at: Date | string;
  closes_at: Date | string;
  level_minutes: number | null;
  min_players: number | null;
  created_at: Date | string;
  called_off_at: Date | string | null;
  call_off_reason: string | null;
  started_at: Date | string | null;
  finished_at: Date | string | null;
}

export interface Games {
  /** Still to come or running, the first one first. */
  ahead: EventView[];
  /** The last 20 that are over, the newest first. */
  past: EventView[];
}

const ms = (time: Date | string): number => new Date(time).getTime();
const msOrNull = (time: Date | string | null): number | null => (time === null ? null : ms(time));

/** Null when the database gave no answer. */
export async function readGames(db: Db, nowMs: number, log: (error: unknown) => void): Promise<Games | null> {
  // By the record and the clock: an opening whose time has passed, and a tournament past its wait, are over before anybody writes it.
  const ahead = `finished_at is null and called_off_at is null
    and (started_at is not null or starts_at > case when kind = 'open' then $1::timestamptz else $2::timestamptz end)`;
  const times = [new Date(nowMs), new Date(nowMs - START_GRACE_MS)];
  try {
    const [coming, over] = await Promise.all([
      db.query<Row>(`select * from table_events where ${ahead} order by starts_at, id`, times),
      db.query<Row>(`select * from table_events where not (${ahead}) order by starts_at desc, id desc limit $3::int`, [...times, PAST_SHOWN]),
    ]);
    const results = await db.query<{ event_id: number; username: string | null; place: number; reason: ResultReason; chips: string; at: Date | string }>(
      `select r.event_id, p.username, r.place, r.reason, r.chips::text as chips, r.at
       from tournament_results r left join players p on p.address = r.address
       where r.event_id = any($1::int[]) order by r.place, r.at`,
      [[...coming, ...over].map((row) => row.id)],
    );
    const view = (row: Row): EventView => {
      const own = results
        .filter((r) => r.event_id === row.id)
        .map((r) => ({ place: r.place, username: r.username ?? "", reason: r.reason, chips: r.chips, atMs: ms(r.at) }));
      // What the clock decided and nobody has written yet.
      const lapsed = row.kind === "tournament" && row.started_at === null && row.finished_at === null && ms(row.starts_at) + START_GRACE_MS <= nowMs;
      return {
        id: row.id,
        table: row.table_id,
        kind: row.kind,
        name: row.name,
        startsAtMs: ms(row.starts_at),
        closesAtMs: ms(row.closes_at),
        createdAtMs: ms(row.created_at),
        startedAtMs: msOrNull(row.started_at),
        // An opening's finished_at only frees its table for the next one: it reads as opened, as in eventsRepo's list.
        finishedAtMs: row.kind === "open" ? null : msOrNull(row.finished_at),
        calledOffAtMs: msOrNull(row.called_off_at) ?? (lapsed ? ms(row.starts_at) + START_GRACE_MS : null),
        callOffReason: row.call_off_reason ?? (lapsed ? "Not enough players." : null),
        levelMinutes: row.level_minutes,
        minPlayers: row.min_players,
        winner: own.find((r) => r.place === 1)?.username || null,
        results: own,
      };
    };
    return { ahead: coming.map(view), past: over.map(view) };
  } catch (error) {
    log(error);
    return null;
  }
}
