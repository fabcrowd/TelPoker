// Turns the API's answers into message text. Every name from the API is escaped here.
import { ADIRI_DISPLAY_UNIT, ADIRI_FAUCET_URL, formatUnitAmount, type TelcoinNetwork } from "@telcoinpoker/shared";
import type { ApiFaucet, ApiLeader, ApiPlayer, ApiReady, ApiTable } from "./api";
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

export function playerText({ player, stats }: ApiPlayer): string {
  return `<b>${escapeHtml(player.username)}</b>${player.bot ? " (bot)" : ""}
Hands: ${stats.hands}
Net: ${net(stats.netWei)}
Big blinds per 100 hands: ${stats.bb100 === null ? "none yet" : stats.bb100.toFixed(1)}
VPIP: ${percent(stats.vpip)}
PFR: ${percent(stats.pfr)}`;
}
