// Scheduled tables and tournaments (PLAN §3.18): what `GET /api/events` answers, what a table says of its event, and the one
// rule that turns an event's record and a time into its state. The server, the page, the Telegram bot and the dashboard all
// use that rule, so they cannot disagree.
import { z } from "zod";

export const EVENT_KINDS = ["open", "tournament"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export type EventState = "planned" | "closed" | "seating" | "open" | "running" | "finished" | "called_off";

export const RESULT_REASONS = ["won", "out_of_chips", "left", "removed"] as const;
export type ResultReason = (typeof RESULT_REASONS)[number];

export const EVENT_NAME_MAX = 40;
/** A tournament's seats open this long before its start. */
export const SEATING_MS = 10 * 60_000;
/** A tournament with too few players waits this long past its start, then it is called off. */
export const START_GRACE_MS = 10 * 60_000;
/** An event that ended or was called off is listed this long. */
export const ENDED_KEPT_MS = 24 * 60 * 60_000;

/** How long before the start a table of kind `open` stops taking new players; null is at once. */
export const CLOSE_LEADS_MS = { at_once: null, hour: 60 * 60_000, ten_minutes: 10 * 60_000 } as const;
export type CloseChoice = keyof typeof CLOSE_LEADS_MS;
export const DEFAULT_CLOSE_CHOICE: CloseChoice = "hour";

/** The tables made for tournaments. */
export const TOURNAMENT_TABLES: readonly number[] = [9, 10];
/** Minutes after which the blinds double. */
export const LEVEL_MINUTES = [5, 8, 10] as const;
export const DEFAULT_LEVEL_MINUTES = 8;
export const LEAST_MIN_PLAYERS = 2;
export const MOST_MIN_PLAYERS = 6;
export const DEFAULT_MIN_PLAYERS = 3;

/** Everybody starts a tournament with the table's smallest buy-in, and the server takes no other. */
export const tournamentStartStack = (minBuyIn: bigint): bigint => minBuyIn;

const atMs = z.number().int();

export const tournamentResultSchema = z.object({
  place: z.number().int().positive(),
  /** Empty when the player has no profile. */
  username: z.string(),
  reason: z.enum(RESULT_REASONS),
  /** Wei the player took from the table. */
  chips: z.string().regex(/^\d+$/),
  atMs,
});
export type TournamentResultView = z.infer<typeof tournamentResultSchema>;

export const eventViewSchema = z.object({
  id: z.number().int(),
  table: z.number().int(),
  kind: z.enum(EVENT_KINDS),
  name: z.string().min(1).max(EVENT_NAME_MAX),
  /** Every time is in milliseconds since 1970, by the server's clock. */
  startsAtMs: atMs,
  /** From when the table takes no new players. */
  closesAtMs: atMs,
  createdAtMs: atMs,
  /** A tournament's first hand: the blind levels count from here. */
  startedAtMs: atMs.nullable(),
  finishedAtMs: atMs.nullable(),
  calledOffAtMs: atMs.nullable(),
  callOffReason: z.string().nullable(),
  /** The two settings of a tournament; null for a table that only opens. */
  levelMinutes: z.number().int().nullable(),
  minPlayers: z.number().int().nullable(),
  /** The username of a tournament's first place, once there is one. */
  winner: z.string().nullable(),
  /** By place. Empty for a table that only opens. */
  results: z.array(tournamentResultSchema),
});
export type EventView = z.infer<typeof eventViewSchema>;

/** What the state is made of. */
export type EventTimes = Pick<EventView, "kind" | "startsAtMs" | "closesAtMs" | "startedAtMs" | "finishedAtMs" | "calledOffAtMs">;

export interface EventMoment {
  state: EventState;
  /** When the clock alone changes the answer next; null when it never does. */
  nextAtMs: number | null;
}

/** The state of an event at a time, and the next moment at which the clock changes it. */
export function eventMoment(event: EventTimes, nowMs: number): EventMoment {
  if (event.calledOffAtMs !== null) return { state: "called_off", nextAtMs: null };
  if (event.finishedAtMs !== null) return { state: "finished", nextAtMs: null };
  if (event.kind === "open") {
    if (nowMs >= event.startsAtMs) return { state: "open", nextAtMs: null };
    return nowMs >= event.closesAtMs ? { state: "closed", nextAtMs: event.startsAtMs } : { state: "planned", nextAtMs: event.closesAtMs };
  }
  if (event.startedAtMs !== null) return { state: "running", nextAtMs: null };
  const late = event.startsAtMs + START_GRACE_MS;
  // Also before the server has written it: a restart must not bring a tournament back.
  if (nowMs >= late) return { state: "called_off", nextAtMs: null };
  const seats = event.startsAtMs - SEATING_MS;
  if (nowMs >= seats) return { state: "seating", nextAtMs: nowMs < event.startsAtMs ? event.startsAtMs : late };
  return nowMs >= event.closesAtMs ? { state: "closed", nextAtMs: seats } : { state: "planned", nextAtMs: Math.min(event.closesAtMs, seats) };
}

/** Whether nothing of the event is left to happen: its table is an ordinary table again. */
export const isEventOver = (state: EventState): boolean => state === "open" || state === "finished" || state === "called_off";

/**
 * Whether somebody who is not seated may take a seat, as §3.18 designs it. A tournament takes players in its seating time only,
 * and its table none before that.
 */
export function takesNewPlayers(event: EventTimes, nowMs: number): boolean {
  const { state } = eventMoment(event, nowMs);
  if (state === "closed") return false;
  return event.kind === "open" || (state !== "planned" && state !== "running");
}
