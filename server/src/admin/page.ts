// The dashboard page, drawn on the server from one snapshot.
import { ADIRI_DISPLAY_UNIT, formatTel, formatUnitAmount } from "@telcoinpoker/shared";
import type { Held } from "./balances";
import { GIFTS_SHOWN, MAX_GIFT_WEI, type GiftRow, type GiftState } from "./gifts";
import { html, render, type Html } from "./html";
import { CLAIM_LIMIT, DAYS_SHOWN, PLAYERS_PER_PAGE, type ClaimRow, type ClaimState, type DayRow, type PlayerRow, type Totals } from "./queries";
import type { LiveTable, ServerStatus } from "./serverStatus";

export interface Snapshot {
  at: Date;
  search: string;
  /** From 1. */
  page: number;
  server: ServerStatus;
  /** Null when the database gave no answer. */
  data: { totals: Totals; found: number; players: PlayerRow[]; claims: ClaimRow[]; days: DayRow[] } | null;
  houseBots: ReadonlySet<string>;
  /** By lower-case address; a player whose balance could not be read is missing. */
  held: ReadonlyMap<string, Held>;
  /** Null when giving chips is off. */
  gifts: GiftSummary | null;
}

export interface GiftSummary {
  address: string;
  balanceWei: bigint | null;
  /** Null when the database gave no answer. */
  rows: GiftRow[] | null;
}

type Level = "warn" | "bad";
const TEL_DIGITS = 4;
const SLOW_GIFT_MS = 10 * 60_000;

const tel = (wei: string): string => `${formatTel(BigInt(wei), TEL_DIGITS)} TEL`;
const chips = (wei: string): string => formatUnitAmount(BigInt(wei), ADIRI_DISPLAY_UNIT);
const count = (n: number): string => n.toLocaleString("en-US");
const when = (at: Date | null): string => (at === null ? "never" : at.toISOString().slice(0, 16).replace("T", " "));

const FEW_CLAIMS = 20;

/** How many more test-TEL claims the faucet can pay; null while its balance or the claim's size is not known. */
function claimsLeft({ ready, claimWei }: Snapshot["server"]): number | null {
  if (!ready?.faucetBalanceWei || claimWei === null || BigInt(claimWei) <= 0n) return null;
  return Number(BigInt(ready.faucetBalanceWei) / BigInt(claimWei));
}

/** What needs the operator's attention, worst first. */
export function alertsOf({ at, server, data, gifts }: Pick<Snapshot, "at" | "server" | "data" | "gifts">): { level: Level; text: string }[] {
  const bad: string[] = [];
  const warn: string[] = [];
  const { ready, tables } = server;
  if (ready === null) bad.push("The game server gave no usable answer on /readyz.");
  else {
    if (!ready.database) bad.push("The game server cannot reach the database.");
    for (const t of ready.tables) {
      if (t.state === "halted") bad.push(`Table ${t.table} is halted. LAUNCH.md section 9 says what to do.`);
      else if (t.state !== "running") warn.push(`Table ${t.table} is ${t.state}.`);
    }
    if (ready.relayerLow) bad.push("The relayer is low on gas: npm run launch:fund-relayer -- --amount <TEL>.");
    if (ready.relayerAddress !== null && ready.relayerBalanceWei === null) warn.push("The relayer's balance has not been read yet.");
    if (ready.faucetAddress && ready.faucetBalanceWei === null) warn.push("The faucet's balance could not be read.");
    if (ready.faucetBalanceWei === "0") bad.push("The faucet is empty: npm run launch:fund-faucet -- --amount <TEL>.");
  }
  const left = claimsLeft(server);
  if (left !== null && left < FEW_CLAIMS && ready?.faucetBalanceWei !== "0") warn.push(`The faucet can pay only ${left} more claims: npm run launch:fund-faucet -- --amount <TEL>.`);
  // A server without the table service has no such route and lists no tables on /readyz.
  if (tables === null && ready?.tables.length !== 0) bad.push("The game server gave no usable answer on /api/tables.");
  if (gifts?.rows?.some((g) => g.state === "sent" && at.getTime() - g.created_at.getTime() > SLOW_GIFT_MS)) warn.push("A gift of chips is still on its way after 10 minutes. No other gift can be sent before it lands.");
  if (data === null) bad.push("This dashboard cannot read the database.");
  else {
    if (data.totals.claimsStuck > 0) warn.push(`Test-TEL claims still unconfirmed after 10 minutes: ${data.totals.claimsStuck}.`);
    if (data.totals.claimsFailed > 0) warn.push(`Test-TEL claims that failed for good: ${data.totals.claimsFailed}.`);
  }
  return [...bad.map((text) => ({ level: "bad" as const, text })), ...warn.map((text) => ({ level: "warn" as const, text }))];
}

const LEVEL_NAME: Record<Level, string> = { bad: "Problem", warn: "Check" };

const alertList = (s: Snapshot): Html => {
  const alerts = alertsOf(s);
  if (alerts.length === 0) return html`<ul class="alerts"><li><strong class="good">✓ All good.</strong> The server, the tables and the database answer.</li></ul>`;
  return html`<ul class="alerts">${alerts.map((a) => html`<li><strong class="${a.level}">▲ ${LEVEL_NAME[a.level]}:</strong> ${a.text}</li>`)}</ul>`;
};

const tile = (label: string, value: string, note: string): Html =>
  html`<div><dt>${label}</dt><dd class="value">${value}</dd><dd class="muted">${note}</dd></div>`;

function tiles({ server, data, gifts }: Snapshot): Html {
  const { ready, tables } = server;
  const left = claimsLeft(server);
  const seats = tables?.flatMap((t) => t.seats) ?? null;
  const people = seats?.filter((s) => !s.bot).length ?? 0;
  const t = data?.totals;
  return html`<dl class="tiles">
    ${tile("People seated now", seats === null ? "–" : count(people), seats === null ? "no answer" : `plus ${seats.length - people} house bots`)}
    ${tile("People who played, 24 h", t ? count(t.active24h) : "–", t ? `${count(t.signedIn)} signed in now` : "no answer")}
    ${tile("Hands, 24 h", t ? count(t.hands24h) : "–", t ? `${count(t.hands)} in all` : "no answer")}
    ${tile("Players", t ? count(t.players) : "–", t ? `${count(t.newPlayers7d)} new in 7 days` : "no answer")}
    ${tile("Relayer gas", ready?.relayerBalanceWei ? tel(ready.relayerBalanceWei) : "–", ready?.relayerAddress ?? "off or no answer")}
    ${gifts !== null && tile("Gift wallet", gifts.balanceWei === null ? "–" : tel(gifts.balanceWei.toString()), gifts.address)}
    ${tile("Faucet", ready?.faucetBalanceWei ? tel(ready.faucetBalanceWei) : "–", [left === null ? "" : `enough for ${count(left)} claims, `, t ? `${count(t.claims)} so far` : "no answer"].join(""))}
  </dl>`;
}

const grid = (head: Html, rows: readonly Html[], columns: number, empty: string): Html =>
  html`<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows.length > 0 ? rows : html`<tr><td colspan="${columns}">${empty}</td></tr>`}</tbody></table></div>`;

const seatText = (t: LiveTable): string =>
  t.seats.length === 0 ? "empty" : t.seats.map((s) => `${s.username}${s.bot ? " (bot)" : ""} ${chips(s.stack)}`).join(" · ");

const tablesView = (tables: LiveTable[] | null): Html =>
  grid(
    html`<th>Table</th><th>Status</th><th class="num">Blinds</th><th class="num">Seated</th><th>Players and stacks</th><th class="num">Pot</th><th class="num">Hands since start</th><th class="num">Hands per hour</th>`,
    (tables ?? []).map(
      (t) => html`<tr><th>${t.name}</th><td class="${t.status === "halted" ? "bad" : ""}">${t.status}</td><td class="num">${chips(t.smallBlind)} / ${chips(t.bigBlind)}</td>
        <td class="num">${t.seats.length} of ${t.maxSeats}</td><td class="wrap">${seatText(t)}</td><td class="num">${t.pot === null ? "–" : chips(t.pot)}</td>
        <td class="num">${count(t.stats.handsSettled)}</td><td class="num">${t.stats.handsPerHour ?? "–"}</td></tr>`,
    ),
    8,
    tables === null ? "The game server gave no answer." : "No tables are configured.",
  );

const daysView = (days: readonly DayRow[]): Html =>
  grid(
    html`<th>Day (UTC)</th><th class="num">New players</th><th class="num">People who played</th><th class="num">Hands</th><th class="num">Test-TEL claims</th>`,
    days.map((d) => html`<tr><th>${d.day}</th><td class="num">${count(d.signups)}</td><td class="num">${count(d.active)}</td><td class="num">${count(d.hands)}</td><td class="num">${count(d.claims)}</td></tr>`),
    5,
    "No data.",
  );

const CLAIM_CLASS: Record<ClaimState, string> = { confirmed: "", failed: "bad", sent: "warn", reserved: "warn" };

/** What each seated player has at the tables, by username. Null when the server gave no answer. */
function atTables(tables: LiveTable[] | null): ReadonlyMap<string, bigint> | null {
  if (tables === null) return null;
  const sums = new Map<string, bigint>();
  for (const seat of tables.flatMap((t) => t.seats)) sums.set(seat.username, (sums.get(seat.username) ?? 0n) + BigInt(seat.stack));
  return sums;
}

const amount = (wei: bigint | undefined): string => (wei === undefined ? "–" : chips(wei.toString()));
const giftUrl = (address: string): string => `/admin/gift?to=${address}`;

function playersView({ data, houseBots, held, server, gifts }: Snapshot): Html {
  const seated = atTables(server.tables);
  return grid(
    html`<th>Username</th>${gifts !== null && html`<th>Chips</th>`}<th class="num">In wallet</th><th class="num">In lobby</th><th class="num">At tables</th><th class="num">Hands</th><th class="num">Net</th><th>Last hand (UTC)</th><th>Joined (UTC)</th><th>Country</th><th>Claim</th><th>Notes</th><th>Wallet</th>`,
    (data?.players ?? []).map((p) => {
      const notes = [houseBots.has(p.address) && "house bot", p.excluded_reason, !p.show_on_leaderboards && "hides from leaderboards"].filter(Boolean).join(", ");
      const own = held.get(p.address);
      return html`<tr><th>${p.username}</th>${gifts !== null && html`<td><a href="${giftUrl(p.address)}">Give chips</a></td>`}<td class="num">${amount(own?.wallet)}</td><td class="num">${amount(own?.lobby)}</td>
        <td class="num">${amount(seated === null ? undefined : (seated.get(p.username) ?? 0n))}</td><td class="num">${count(p.hands)}</td><td class="num">${chips(p.net_wei)}</td>
        <td>${when(p.last_hand_at)}</td><td>${when(p.created_at)}</td><td>${p.country}</td><td>${p.claim ?? "none"}</td><td>${notes}</td><td class="mono">${p.address}</td></tr>`;
    }),
    gifts === null ? 12 : 13,
    data === null ? "The database gave no answer." : "No player matches.",
  );
}

function pager({ data, page, search }: Snapshot): Html {
  const found = data?.found ?? 0;
  const last = Math.max(1, Math.ceil(found / PLAYERS_PER_PAGE));
  const link = (to: number, text: string): Html => html`<a href="${`/admin?${new URLSearchParams({ q: search, page: String(to) })}#players`}">${text}</a>`;
  const from = (page - 1) * PLAYERS_PER_PAGE;
  return html`<p class="pages muted"><span>${found === 0 ? "None found" : `${count(from + 1)} to ${count(Math.min(from + PLAYERS_PER_PAGE, found))} of ${count(found)} registered${search === "" ? "" : " that match"}, newest first. Amounts in chips.`}</span>${page > 1 && link(page - 1, "Newer")}${page < last && link(page + 1, "Older")}</p>`;
}

const GIFT_TEXT: Record<GiftState, { text: string; look: string }> = {
  reserved: { text: "being sent", look: "warn" },
  sent: { text: "on its way", look: "warn" },
  confirmed: { text: "arrived", look: "good" },
  failed: { text: "refused by the wallet", look: "bad" },
  cancelled: { text: "not sent", look: "" },
  replaced: { text: "probably not sent, check the player's wallet before you give again", look: "bad" },
};

const giftsView = (rows: readonly GiftRow[] | null): Html =>
  grid(
    html`<th>Time (UTC)</th><th>Player</th><th class="num">Chips</th><th>State</th><th>Transaction</th>`,
    (rows ?? []).map((g) => html`<tr><td>${when(g.created_at)}</td><th>${g.username ?? g.address}</th><td class="num">${chips(g.amount_wei)}</td><td class="${GIFT_TEXT[g.state].look}">${GIFT_TEXT[g.state].text}</td><td class="mono">${g.tx_hash ?? "–"}</td></tr>`),
    5,
    rows === null ? "The gifts could not be read. Do not send one again before this list is back." : "No chips given yet.",
  );

const claimsView = (claims: readonly ClaimRow[]): Html =>
  grid(
    html`<th>Time (UTC)</th><th>Player</th><th>Wallet</th><th class="num">Amount</th><th>State</th><th>Transaction</th>`,
    claims.map(
      (c) => html`<tr><td>${when(c.created_at)}</td><th>${c.username ?? "no username"}</th><td class="mono">${c.address}</td><td class="num">${tel(c.amount_wei)}</td>
        <td class="${CLAIM_CLASS[c.state]}">${c.state}</td><td class="mono">${c.tx_hash ?? "–"}</td></tr>`,
    ),
    6,
    "Nobody has claimed yet.",
  );

const shell = (title: string, body: Html): string => render(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/admin/style.css"><script src="/admin/app.js" defer></script></head>
<body><main>${body}</main></body></html>`);

export function dashboard(s: Snapshot): string {
  return shell("TelcoinPoker admin", html`
<header><h1>TelcoinPoker admin</h1><p class="muted" id="updated" data-live>Updated ${s.at.toISOString().slice(0, 19).replace("T", " ")} UTC, refreshes every 15 seconds.</p>
<p class="bad" id="refresh" role="status"></p></header>
<section id="alerts" data-live>${alertList(s)}</section>
<section id="tiles" data-live>${tiles(s)}</section>
<section><h2>Tables now</h2><div id="tables" data-live>${tablesView(s.server.tables)}</div><p class="muted">Amounts in chips, as players see them.</p></section>
<section><h2>Registered players</h2>
<form method="get" action="/admin"><input type="search" name="q" value="${s.search}" maxlength="64" placeholder="Username or wallet address" aria-label="Search players"><button>Search</button></form>
<div id="players" data-live>${playersView(s)}${pager(s)}</div></section>
${s.gifts !== null && html`<section><h2>Chips given</h2><div id="gifts" data-live>${giftsView(s.gifts.rows)}</div><p class="muted">The newest ${GIFTS_SHOWN}.</p></section>`}
<section><h2>Last ${DAYS_SHOWN} days</h2><div id="days" data-live>${daysView(s.data?.days ?? [])}</div><p class="muted">House bots are not counted as people.</p></section>
<section><h2>Test-TEL claims</h2><div id="claims" data-live>${claimsView(s.data?.claims ?? [])}</div><p class="muted">The newest ${CLAIM_LIMIT}.</p></section>`);
}

export interface GiftPage {
  player: { address: string; username: string };
  held: Held | undefined;
  gifts: GiftSummary;
  /** A new one for each form shown: the same form sent twice is one gift. */
  formId: string;
  /** Why the gift that was just asked for was not made. */
  error: string | null;
}

export function giftPage({ player, held, gifts, formId, error }: GiftPage): string {
  return shell(`Give chips to ${player.username}`, html`
<header><h1>Give chips to ${player.username}</h1><p><a href="/admin">Back to the dashboard</a></p><p class="bad" id="refresh" role="status"></p></header>
<section><p class="mono">${player.address}</p>
<p id="held" data-live>In wallet: ${amount(held?.wallet)} chips. In lobby: ${amount(held?.lobby)} chips. The gift wallet holds ${amount(gifts.balanceWei ?? undefined)} chips.</p></section>
<section>${error !== null && html`<p class="bad" role="alert">▲ ${error}</p>`}
<form class="gift" method="post" action="${giftUrl(player.address)}"><input type="hidden" name="id" value="${formId}">
<label for="chips">Chips, at most ${amount(MAX_GIFT_WEI)}</label><input id="chips" name="chips" inputmode="decimal" autocomplete="off" maxlength="30" required>
<button>Give chips</button></form>
<p class="muted">The chips go to the player's own wallet, and the player adds them to the lobby. A gift cannot be taken back.</p></section>
<section><h2>Given to ${player.username}</h2><div id="gifts" data-live>${giftsView(gifts.rows)}</div></section>`);
}
