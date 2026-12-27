// Turns the API's answers into message text. Every name from the API is escaped here.
import { ADIRI_DISPLAY_UNIT, ADIRI_FAUCET_URL, formatUnitAmount, START_GRACE_MS, tournamentStartStack, type EventView, type TelcoinNetwork } from "@telcoinpoker/shared";
import type { ApiFaucet, ApiLeader, ApiPlayer, ApiReady, ApiRecap, ApiTable } from "./api";
import { escapeHtml } from "./html";

const MAX_TABLES = 20;

const chips = (wei: bigint): string => formatUnitAmount(wei, ADIRI_DISPLAY_UNIT);
const net = (wei: bigint): string => `${wei > 0n ? "+" : ""}${chips(wei)} chips`;
const percent = (ratio: number | null): string => (ratio === null ? "none yet" : `${Math.round(ratio * 100)}%`);

export const shownTables = (tables: ApiTable[]): ApiTable[] => tables.slice(0, MAX_TABLES);

export function tablesText(tables: ApiTable[]): string {
  if (tables.length === 0) return "No table is open right now.";
  const lines = shownTables(tables).map((t) => {
    const bots = t.seats.filter((s) => s.bot).length;
    const label = bots === 0 ? "" : ` (${bots} ${bots === 1 ? "bot" : "bots"})`;
    const state = t.status === "running" || t.status === "open" || t.status === "waiting" ? "" : `\n${escapeHtml(t.status)}`;
    return `<b>${escapeHtml(t.name)}</b>\nBlinds ${chips(t.smallBlind)}/${chips(t.bigBlind)} chips\nBuy-in ${chips(t.minBuyIn)} to ${chips(t.maxBuyIn)} chips\n${t.seats.length} of ${t.maxSeats} seats taken${label}${state}`;
  });
  return lines.join("\n\n");
}

export function statusText(ready: ApiReady): string {
  if (!ready.ok) return "The room is not ready right now. Try again in a few minutes.";
  const running = ready.tables.filter((t) => t.state === "running").length;
  return ready.tables.length === 0 ? "The room is up." : `The room is up. Tables running: ${running} of ${ready.tables.length}.`;
}

export function chipsText(faucet: ApiFaucet): string {
  const claim = faucet.enabled ? `The site's claim is switched on. One claim sends ${chips(faucet.amountWei)} chips.` : "The site's claim is switched off at the moment.";
  return `<b>Free test chips</b>
${claim}

1. Open the site and connect your wallet.
2. Press Add Adiri to my wallet.
3. Sign in and pick a username.
4. Press the claim button when it appears.
5. Open a table, then the Cashier, and press Add chips.
6. Press Sit here at a free seat.

Each account can claim once. The <a href="${ADIRI_FAUCET_URL}">public Adiri faucet</a> is a second source of test TEL. Chips have no value.`;
}

export function networkText(network: TelcoinNetwork): string {
  const explorer = network.blockExplorerUrls?.[0];
  return `<b>${escapeHtml(network.chainName)}</b>
Chain ID: <code>${network.chainId}</code>
RPC: <code>${escapeHtml(network.rpcUrls[0] ?? "")}</code>
Currency: <code>${escapeHtml(network.nativeCurrency.symbol)}</code>${explorer ? `\nExplorer: <code>${escapeHtml(explorer)}</code>` : ""}

On the site, the button Add Adiri to my wallet adds it for you. This is a test network: test TEL has no value.`;
}

export function topText(leaders: ApiLeader[]): string {
  if (leaders.length === 0) return "Nobody is on the 7-day leaderboard yet.";
  const lines = leaders.slice(0, 5).map((l) => `${l.rank}. ${escapeHtml(l.username)}${l.bot ? " (bot)" : ""}: ${net(l.netWei)}, ${l.hands} hands`);
  return `<b>Top of the last 7 days</b>\n${lines.join("\n")}`;
}

/** A pot as "2,400 chips (240 big blinds)", in whole big blinds. */
const potSize = (pot: bigint, bigBlind: bigint): string => {
  const blinds = pot / bigBlind;
  return `${chips(pot)} chips (${blinds.toLocaleString("en-US")} big ${blinds === 1n ? "blind" : "blinds"})`;
};

/** Plain text: the table's name is cleaned by the caller, and no player is named. */
export function potAlertText(name: string, pot: bigint, bigBlind: bigint): string {
  return `Big pot at ${name}: ${potSize(pot, bigBlind)}.\nTest chips have no value.`;
}

export function dailyText({ hands, players, largestPot }: ApiRecap): string {
  const pot = largestPot === null ? [] : [`Largest pot: ${potSize(largestPot.potWei, largestPot.bigBlindWei)} at Table ${largestPot.tableNumber}`];
  return ["Today at the tables", ...pot, `Hands played: ${hands.toLocaleString("en-US")}`, `Players: ${players.toLocaleString("en-US")}`, "Test chips have no value."].join("\n");
}

/** Sent as plain text, so a name needs no escaping and can carry no markup. */
export function weeklyText(leaders: ApiLeader[]): string {
  const lines = leaders.map((l, i) => `${i + 1}. ${l.username}: ${net(l.netWei)}, ${l.hands} ${l.hands === 1 ? "hand" : "hands"}`);
  return `Top players of the last 7 days\n${lines.join("\n")}\nTest chips have no value.`;
}

// The posts of a scheduled table or tournament. All are sent as plain text, so a name needs no escaping and can carry no
// markup. `table` is the table's name, cleaned by the caller.

const EASTERN = "America/New_York";
const clockEt = new Intl.DateTimeFormat("en-US", { timeZone: EASTERN, hour: "numeric", minute: "2-digit", hourCycle: "h12" });
const dayEt = new Intl.DateTimeFormat("en-US", { timeZone: EASTERN, weekday: "long", month: "long", day: "numeric" });

/** "8:00 PM ET (01:00 UTC)". Built from the parts: the formatter's own spaces differ between Node versions. */
function startTime(atMs: number): string {
  const part = Object.fromEntries(clockEt.formatToParts(atMs).map((p) => [p.type, p.value]));
  return `${part.hour}:${part.minute} ${part.dayPeriod} ET (${new Date(atMs).toISOString().slice(11, 16)} UTC)`;
}

const post = (...lines: string[]): string => [...lines, "Test chips have no value."].join("\n");
const sentence = (name: string): string => (/[.!?]$/.test(name) ? name : `${name}.`);
const inTime = (minutes: number): string => (minutes === 60 ? "1 hour" : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`);

export function eventAheadText(table: string, event: EventView, minutes: number, listed: ApiTable | undefined): string {
  const when = `${inTime(minutes)}, at ${startTime(event.startsAtMs)}. ${sentence(event.name)}`;
  if (event.kind === "open") {
    const blinds = listed ? ` Blinds ${chips(listed.smallBlind)} / ${chips(listed.bigBlind)}.` : "";
    return post(`${table} opens in ${when}${blinds}`);
  }
  const stack = listed ? `everyone starts with ${chips(tournamentStartStack(listed.minBuyIn))} chips, ` : "";
  const format = `${stack}blinds double every ${event.levelMinutes} minutes, last one standing keeps the chips on the table.`;
  return post(`A tournament at ${table} starts in ${when} ${format.charAt(0).toUpperCase()}${format.slice(1)}`);
}

export const tableSoonText = (table: string, minutes: number): string => post(`${table} opens in ${inTime(minutes)}.`);

export const tableOpenText = (table: string, event: EventView): string => post(`${table} is open. ${sentence(event.name)} Take a seat.`);

export function seatsOpenText(table: string, minutes: number, listed: ApiTable | undefined): string {
  const seats = listed ? `, ${listed.maxSeats} in all` : "";
  return post(`${table}: the tournament starts in ${inTime(minutes)}. Seats are open now${seats}.`);
}

/** `players`: 0 when the table could not be found, and then no number is given. */
export function tournamentStartedText(table: string, event: EventView, players: number): string {
  const count = players > 0 ? ` with ${players} ${players === 1 ? "player" : "players"}` : "";
  return post(`${table}: the tournament has started${count}. ${sentence(event.name)}`);
}

export function tournamentOverText(table: string, event: EventView): string {
  const places = event.results.map((r) => `${r.place === 1 ? "Winner:" : `${r.place}.`} ${r.username || "a player without a name"}`);
  return post(`${table}: the tournament is over. ${sentence(event.name)}`, ...places);
}

export function eventMovedText(table: string, event: EventView): string {
  const when = `${dayEt.format(event.startsAtMs)}, at ${startTime(event.startsAtMs)}. ${sentence(event.name)}`;
  if (event.kind === "open") return post(`${table} has a new time. It opens ${when}`);
  return post(`The tournament at ${table} has a new time. It starts ${when}`);
}

export function eventOffText(table: string, event: EventView): string {
  if (event.kind === "open") return post(`${table} will not open at ${startTime(event.startsAtMs)}. ${event.name} is called off.`);
  // Called off once the grace time was over, and never started: too few players. Before that it was the operator.
  const few = event.startedAtMs === null && (event.calledOffAtMs ?? Infinity) >= event.startsAtMs + START_GRACE_MS;
  return post(`${table}: the tournament is called off${few ? ", because too few players came" : ""}. ${sentence(event.name)}`);
}

export interface LiveFacts {
  name: string;
  players: number;
  free: number;
  botSeats: number;
  /** Whole hours the game has been going, as far as the bot has seen it. */
  hours: number;
  /** Hands settled in the last hour; null when the list gives none. */
  hands: number | null;
  /** The largest pot the bot saw settle in the last hour; 0 for none. */
  pot: bigint;
  /** The bot has read the tables for a whole hour, so that `pot` is the largest there was. */
  wholeHour: boolean;
  /** How many updates went out before: the words change with it. */
  turn: number;
  second?: { name: string; players: number };
}

/** A live update of a game that is going on. Plain text, and no player is named. */
export function liveText({ name, players, free, botSeats, hours, hands, pot, wholeHour, turn, second }: LiveFacts): string {
  const open = free > 0 ? `${free} ${free === 1 ? "seat" : "seats"} open` : `${botSeats} bot seats to take`;
  let lead = `${name} is still going: ${players} players, ${open}.`;
  if (free + botSeats === 1) lead = `One seat left at ${name}: ${players} players are seated.`;
  else if (turn % 2 === 1 && hours >= 1) lead = `${name} has been going for ${hours} ${hours === 1 ? "hour" : "hours"}: ${players} players, ${open}.`;
  else if (turn % 4 === 2 || turn % 2 === 1) lead = `${players} players are at ${name} and ${free > 0 ? `${free} seats are open` : `${botSeats} bot seats can be taken`}.`;

  const played = hands === null ? null : `${hands} hands in the last hour`;
  const large = pot > 0n ? `${chips(pot)} chips` : null;
  // Both, then the hands alone, then the pot alone, as far as there is something to say.
  const which = turn % 3;
  let fact: string | null = null;
  if (played !== null && large !== null && which === 0) fact = `${played}, ${wholeHour ? `biggest pot ${large}` : `one of them a pot of ${large}`}.`;
  else if (played !== null && (which !== 2 || large === null)) fact = `${played}.`;
  else if (large !== null) fact = wholeHour ? `Biggest pot in the last hour: ${large}.` : `A pot of ${large} in the last hour.`;

  const also = second ? `${second.name} is busy too, with ${second.players} players.` : null;
  return post(...[lead, fact, also].filter((line) => line !== null));
}

export function playerText({ player, stats }: ApiPlayer): string {
  return `<b>${escapeHtml(player.username)}</b>${player.bot ? " (bot)" : ""}
Hands: ${stats.hands}
Net: ${net(stats.netWei)}
Big blinds per 100 hands: ${stats.bb100 === null ? "none yet" : stats.bb100.toFixed(1)}
VPIP: ${percent(stats.vpip)}
PFR: ${percent(stats.pfr)}`;
}
