import { formatTel, formatUnitAmount, parseWeiString, type LobbySeatView, type LobbyTableStats, type LobbyTableView } from "@telcoinpoker/shared";
import { EMPTY_VALUE } from "../format";
import { exactText, telText } from "../table/amounts";
import { displayUnit, showsChips } from "../unit";

export type TableKind = "all" | "bots" | "people";

export interface LobbyFilter {
  hideFull: boolean;
  search: string;
  /** Absent means all tables. */
  kind?: TableKind;
}

/** The table supports house bots. A server that sends no `botsMax` only says how many join. */
export const hasBots = (table: LobbyTableView): boolean => (table.botsMax ?? table.houseBots) > 0;

/** A halted or stopped table takes no buy-in. */
export const isOpen = (table: LobbyTableView): boolean => table.status !== "halted" && table.status !== "stopped";

/** Seats nobody can buy now: the taken ones, and those held or being bought. */
export const seatsTaken = (table: LobbyTableView): number => table.seats.length + (table.held?.length ?? 0);

export const isFull = (table: LobbyTableView): boolean => seatsTaken(table) >= table.maxSeats;

export const hasFreeSeat = (table: LobbyTableView): boolean => isOpen(table) && !isFull(table);

/** A person is seated, or a seat is held for one. House bots alone do not count. */
export const hasLivePlayers = (table: LobbyTableView): boolean => table.seats.some((seat) => !seat.bot) || (table.held ?? []).some((seat) => seat.username !== null);

/** Tables with live players first; the order inside each group stays as listed. */
export function livePlayersFirst(tables: readonly LobbyTableView[]): LobbyTableView[] {
  return [...tables].sort((a, b) => Number(hasLivePlayers(b)) - Number(hasLivePlayers(a)));
}

/** House bot seats at a full table that a player can still ask for; none on a table service that takes no claims. */
export function botSeatsToTake(table: LobbyTableView): number {
  const { claims } = table;
  if (claims === undefined || !isOpen(table) || !isFull(table)) return 0;
  return table.seats.filter((s) => s.bot && !claims.includes(s.seat)).length;
}

export const botSeatsText = (n: number): string => `Full · ${n} bot ${n === 1 ? "seat" : "seats"} you can take`;

export function filterTables(tables: readonly LobbyTableView[], { hideFull, search, kind = "all" }: LobbyFilter, username: string | null = null): LobbyTableView[] {
  const wanted = search.trim().toLowerCase();
  return tables.filter(
    (t) => !(hideFull && isFull(t) && botSeatsToTake(t) === 0 && !hasSeatFor(t, username)) && (kind === "all" || hasBots(t) === (kind === "bots")) && t.name.toLowerCase().includes(wanted),
  );
}

export function mySeat(table: LobbyTableView, username: string | null): LobbySeatView | null {
  return username === null ? null : (table.seats.find((s) => s.username === username) ?? null);
}

/** The player sits at the table, or a seat there is held for them or being bought by them. */
export function hasSeatFor(table: LobbyTableView, username: string | null): boolean {
  return mySeat(table, username) !== null || (username !== null && (table.held ?? []).some((h) => h.username === username));
}

/** 0 where people sit, 1 where house bots join a lone player, 2 where a new player would sit alone. */
const companyRank = (table: LobbyTableView): number => (table.seats.some((s) => !s.bot) ? 0 : table.houseBots > 0 ? 1 : 2);

/**
 * A table with a free seat that the player can buy in at: where people sit first, then where bots join, so a hand can start; then in list order. One where the player already sits is passed over: a player holds
 * one seat per table. `reachWei` is what the player could buy in with; while it is unknown (null) every table counts as affordable.
 * A full table with a bot seat to take comes after every table with a free seat.
 */
export function quickSeat(tables: readonly LobbyTableView[], username: string | null, reachWei: bigint | null = null): LobbyTableView | null {
  const open = tables.filter((t) => (hasFreeSeat(t) || botSeatsToTake(t) > 0) && !hasSeatFor(t, username) && (reachWei === null || parseWeiString(t.minBuyIn) <= reachWei));
  return open.sort((a, b) => Number(isFull(a)) - Number(isFull(b)) || companyRank(a) - companyRank(b))[0] ?? null;
}

export type StakeTier = 1 | 2 | 3;

/** Where a table's big blind stands among the listed ones: 1 lowest, 3 highest, 2 between. Null when they are all the same. */
export function stakeTier(tables: readonly LobbyTableView[], table: LobbyTableView): StakeTier | null {
  const blinds = tables.map((t) => parseWeiString(t.bigBlind));
  const at = parseWeiString(table.bigBlind);
  const lower = blinds.some((b) => b < at);
  const higher = blinds.some((b) => b > at);
  if (lower) return higher ? 2 : 3;
  return higher ? 1 : null;
}

/** A seat is held for the player at a table whose minimum buy-in is more than they can reach. False while the reach is unknown. */
export function heldSeatNeedsChips(tables: readonly LobbyTableView[], username: string | null, reachWei: bigint | null): boolean {
  if (username === null || reachWei === null) return false;
  return tables.some((t) => mySeat(t, username) === null && hasSeatFor(t, username) && reachWei < parseWeiString(t.minBuyIn));
}

export function stackAtTables(tables: readonly LobbyTableView[], username: string | null): bigint {
  return tables.reduce((sum, t) => sum + parseWeiString(mySeat(t, username)?.stack ?? "0"), 0n);
}

const counted = (n: number, noun: string): string => `${n.toLocaleString("en-US")} ${noun}${n === 1 ? "" : "s"}`;

export function summary(tables: readonly LobbyTableView[]): string {
  const seats = tables.flatMap((t) => t.seats);
  const bots = seats.filter((s) => s.bot).length;
  const people = `${counted(tables.filter(isOpen).length, "table")} open · ${counted(seats.length - bots, "player")} seated`;
  return bots === 0 ? people : `${people} · ${counted(bots, "house bot")}`;
}

/** For text that has decimals: "0.10" is "0.1", "10,000.00" is "10,000". */
const dropZeros = (text: string): string => text.replace(/\.?0+$/, "");

/** An exact TEL amount without trailing zeros: "0.0005", "0.1", "10,000". */
export const shortTel = (wei: string | bigint): string => dropZeros(telText(wei));

const FELT_DECIMALS = 5;

/** An amount on the small felt: cut after five decimals, never rounded up. The exact value goes in the title. */
export const feltTel = (wei: string): string => dropZeros(formatTel(parseWeiString(wei), FELT_DECIMALS));

/** Said of a table that has house bots; a table without them says nothing about bots. */
export const botsJoinText = (houseBots: number): string => `${houseBots} ${houseBots === 1 ? "bot joins" : "bots join"} when you sit`;

const inChips = (wei: string | bigint): string => formatUnitAmount(typeof wei === "bigint" ? wei : parseWeiString(wei), displayUnit());

/** A stake or buy-in in the list, in the display unit, with every decimal it needs: it is a limit a player is held to. */
export const shortAmount = (wei: string | bigint): string => (showsChips() ? exactText(wei) : shortTel(wei));

/** A pot or stack on the small felt, in the display unit. */
export const feltAmount = (wei: string): string => (showsChips() ? inChips(wei) : feltTel(wei));

export function avgPotText({ avgPotBb }: LobbyTableStats): string {
  return avgPotBb === null ? EMPTY_VALUE : `${avgPotBb.toLocaleString("en-US", { maximumFractionDigits: 1 })} BB`;
}

const RADIUS_X = 38;
const RADIUS_Y = 37;

/** Where a seat's centre goes on the small felt, in percent of its box: seat 0 at the bottom, then clockwise. */
export function seatSpot(seat: number, maxSeats: number): { left: number; top: number } {
  const angle = Math.PI / 2 + (2 * Math.PI * seat) / maxSeats;
  const round = (v: number): number => Math.round(v * 10) / 10;
  return { left: round(50 + RADIUS_X * Math.cos(angle)), top: round(50 + RADIUS_Y * Math.sin(angle)) };
}
