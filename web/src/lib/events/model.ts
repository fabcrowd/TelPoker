// What the page says of a scheduled game (PLAN §3.18). The state itself comes from the shared `eventMoment`, so the page, the
// server and the bot cannot disagree; only the words and the arithmetic of the page are here.
import {
  DEFAULT_LEVEL_MINUTES, eventMoment, isEventOver, SEATING_MS, TOURNAMENT_TABLES, takesNewPlayers,
  type EventTimes, type EventView, type PublicSeatView, type TableRulesView,
} from "@telcoinpoker/shared";

const DAY_MS = 24 * 60 * 60_000;
/** Further off than this a weekday alone could be either of two, so the date is named too. */
const WEEKDAY_ENOUGH_MS = 6 * DAY_MS;
/** How near the opening a "not yet" of the server is only its clock or its read lagging. */
const JUST_OPENED_MS = 30_000;
/** How many games the lobby's strip names. */
const GAMES_SHOWN = 3;

const two = (n: number): string => String(n).padStart(2, "0");

/** "42:10", or "1:02:10" from an hour up. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const rest = `${two(Math.floor(total / 60) % 60)}:${two(total % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

/** "Sat 8:00 PM" in the reader's own time zone; with the date when it is about a week off. */
export function dayTimeText(atMs: number, nowMs: number, timeZone?: string): string {
  const at = new Date(atMs);
  const weekday = at.toLocaleDateString("en-US", { timeZone, weekday: "short" });
  const time = at.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  if (atMs - nowMs <= WEEKDAY_ENOUGH_MS) return `${weekday} ${time}`;
  return `${weekday}, ${at.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric" })}, ${time}`;
}

/** The full day and time, with the zone's name. */
export const fullTimeText = (atMs: number): string =>
  new Date(atMs).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).replace(/\u202f/g, " ");

/** "in 42:10", or the day and time when that is more than a day off. */
export const untilText = (atMs: number, nowMs: number): string => (atMs - nowMs > DAY_MS ? dayTimeText(atMs, nowMs) : `in ${clockText(atMs - nowMs)}`);

export const isAhead = (event: EventView | null | undefined, nowMs: number): boolean => event != null && !isEventOver(eventMoment(event, nowMs).state);

export function tileText(event: EventView, nowMs: number): string {
  const { state } = eventMoment(event, nowMs);
  if (event.kind === "open") return `Opens ${untilText(event.startsAtMs, nowMs)}`;
  if (state === "running") return "Running";
  if (state !== "seating") return `Starts ${untilText(event.startsAtMs, nowMs)}`;
  return nowMs < event.startsAtMs ? `Seats are open. Starts ${untilText(event.startsAtMs, nowMs)}` : "Seats are open. Waiting for players";
}

/** Whether somebody who is not seated has no way in now. While the time is not known, a game ahead keeps them out. */
export function closedToNew(event: EventView | null | undefined, nowMs: number | null): boolean {
  if (event == null) return false;
  if (nowMs === null) return true;
  return isAhead(event, nowMs) && !takesNewPlayers(event, nowMs);
}

/** A tournament's table with no game ahead or running: it may still be listed for who sits there, but nobody new is sent to it. */
export function noGameAt(table: { id: number; event?: EventView | null }, nowMs: number | null): boolean {
  // An older server sends no field: nothing changes.
  if (table.event === undefined || !TOURNAMENT_TABLES.includes(table.id)) return false;
  return table.event === null || (nowMs !== null && !isAhead(table.event, nowMs));
}

/** The server's words for a way in that its own clock does not open yet. */
export const isNotYet = (message: string): boolean => /^This table (opens at|is kept for a tournament)/.test(message);

export function justOpened(event: EventTimes, nowMs: number): boolean {
  const opensAt = event.kind === "tournament" ? event.startsAtMs - SEATING_MS : event.startsAtMs;
  return Math.abs(nowMs - opensAt) <= JUST_OPENED_MS;
}

/** A tournament's table is listed only while a game is ahead or running there, or while somebody is still seated at it. */
export function lobbyListed(table: { id: number; event?: EventView | null; seats: readonly unknown[] }, nowMs: number | null): boolean {
  // An older server sends no field: nothing changes.
  if (table.event === undefined || !TOURNAMENT_TABLES.includes(table.id)) return true;
  if (table.event !== null && (nowMs === null || isAhead(table.event, nowMs))) return true;
  return table.seats.length > 0;
}

export interface NextGame {
  id: number;
  table: string;
  event: EventView;
}

export function nextGames(tables: readonly { id: number; name: string; event?: EventView | null }[], nowMs: number): { shown: NextGame[]; more: number } {
  const games = tables
    .flatMap(({ id, name, event }) => (event != null && isAhead(event, nowMs) ? [{ id, table: name, event }] : []))
    .sort((a, b) => a.event.startsAtMs - b.event.startsAtMs);
  return { shown: games.slice(0, GAMES_SHOWN), more: Math.max(0, games.length - GAMES_SHOWN) };
}

/**
 * The blind level by the clock (1 is the start level), the blinds that come next and the time to them. The start blinds are
 * a 200th and a 100th of the start stack, and they stop doubling at a twentieth of the table's largest buy-in (§3.18).
 */
export function blindLevel(event: EventView, rules: Pick<TableRulesView, "minBuyIn" | "maxBuyIn">, nowMs: number): { level: number; next: { small: bigint; big: bigint } | null; inMs: number } | null {
  if (event.startedAtMs === null) return null;
  const every = (event.levelMinutes ?? DEFAULT_LEVEL_MINUTES) * 60_000;
  const passed = Math.max(0, nowMs - event.startedAtMs);
  const cap = BigInt(rules.maxBuyIn) / 20n;
  let big = BigInt(rules.minBuyIn) / 100n;
  let level = 1;
  for (let i = Math.floor(passed / every); i > 0 && big * 2n <= cap; i -= 1) {
    big *= 2n;
    level += 1;
  }
  const next = big * 2n <= cap ? { small: big, big: big * 2n } : null;
  return { level, next, inMs: every - (passed % every) };
}

export const playersLeft = (seats: readonly Pick<PublicSeatView, "stack" | "inHand" | "folded">[]): number =>
  seats.filter((s) => BigInt(s.stack) > 0n || (s.inHand && !s.folded)).length;

export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
}
