// GET /api/tables: what the lobby shows of the server's tables. Wei travel as decimal strings. Everything here is already
// public to every spectator of the table (PublicTableState in table.ts): no card, seed or address.
import type { EventView } from "./events.js";
import type { TableStatus } from "./table.js";

export interface LobbySeatView {
  /** Counts from 0, like the seats of the table state. */
  seat: number;
  username: string;
  country: string;
  stack: string;
  /** A house bot: a program the operator runs. It is labeled wherever the seat is shown. */
  bot: boolean;
  /** As on `PublicSeatView`. */
  portrait?: string | null;
  /** The operator's own account. Present only then; the Telegram bot does not announce it. */
  staff?: true;
}

export interface LobbyTableStats {
  /** Hands settled at this table since the server started. A voided hand does not count. */
  handsSettled: number;
  /** Hands settled in the last hour, never extrapolated. Null until enough of them have settled to say something. */
  handsPerHour: number | null;
  /** Average pot of the same hands in big blinds, rake included and uncalled bets left out. Null when `handsPerHour` is. */
  avgPotBb: number | null;
}

export interface LobbyTableView {
  id: number;
  /** The number people know the table by, on a replacement table only; absent: the id. `/table/{number}` of a table that
   *  is not in service leads to the one listed with that number. */
  number?: number;
  name: string;
  game: string;
  smallBlind: string;
  bigBlind: string;
  minBuyIn: string;
  maxBuyIn: string;
  /** Wei each dealt-in seat pays per hand; "0" when the table has none. */
  handFee: string;
  maxSeats: number;
  /** House bots that serve this table: they sit down when a visitor does and leave when no visitor is seated. 0 for a table without bots. */
  houseBots: number;
  /** The table's house bots, 0 at a players-only table: unlike `houseBots`, a vote does not change it. Absent from an older server. */
  botsMax?: number;
  /** The taken seats only, by seat number. */
  seats: LobbySeatView[];
  status: TableStatus;
  handInPlay: boolean;
  /** The pot of the hand in play, or null between hands. */
  pot: string | null;
  stats: LobbyTableStats;
  /** Seat numbers of the bot seats somebody has claimed. Absent only from an older table service. */
  claims?: number[];
  /**
   * Seats nobody sits in that cannot be bought now: a seat held for a player, or one with a buy-in in flight. `username` is that
   * player, or null when the public state does not carry it. Absent from a server that predates this field.
   */
  held?: { seat: number; username: string | null }[];
  /**
   * The last 5 settled hands since the server started, oldest first; a voided hand is never listed. `hand` is its id, `pot` its
   * settled pot in wei and `players` how many of those dealt in are not house bots. Absent from an older server.
   */
  pots?: { hand: string; pot: string; players: number }[];
  /** The table's scheduled event that is ahead or running (PLAN §3.18), or null. Absent from an older server. */
  event?: EventView | null;
}
