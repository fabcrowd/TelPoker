// The dashboard page, drawn on the server from one snapshot.
import { ADIRI_DISPLAY_UNIT, formatTel, formatUnitAmount } from "@telcoinpoker/shared";
import { html, render, type Html } from "./html";
import { CLAIM_LIMIT, DAYS_SHOWN, PLAYER_LIMIT, type ClaimRow, type ClaimState, type DayRow, type PlayerRow, type Totals } from "./queries";
import type { LiveTable, ServerStatus } from "./serverStatus";

export interface Snapshot {
  at: Date;
  search: string;
  server: ServerStatus;
  /** Null when the database gave no answer. */
  data: { totals: Totals; players: PlayerRow[]; claims: ClaimRow[]; days: DayRow[] } | null;
  houseBots: ReadonlySet<string>;
}

type Level = "warn" | "bad";
const TEL_DIGITS = 4;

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
export function alertsOf({ server, data }: Pick<Snapshot, "server" | "data">): { level: Level; text: string }[] {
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

function tiles({ server, data }: Snapshot): Html {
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

const playersView = (players: readonly PlayerRow[], houseBots: ReadonlySet<string>): Html =>
  grid(
    html`<th>Username</th><th>Wallet</th><th>Country</th><th>Joined (UTC)</th><th class="num">Hands</th><th class="num">Net, chips</th><th>Last hand (UTC)</th><th>Claim</th><th>Notes</th>`,
    players.map((p) => {
      const notes = [houseBots.has(p.address) && "house bot", p.excluded_reason, !p.show_on_leaderboards && "hides from leaderboards"].filter(Boolean).join(", ");
      return html`<tr><th>${p.username}</th><td class="mono">${p.address}</td><td>${p.country}</td><td>${when(p.created_at)}</td><td class="num">${count(p.hands)}</td>
        <td class="num">${chips(p.net_wei)}</td><td>${when(p.last_hand_at)}</td><td>${p.claim ?? "none"}</td><td>${notes}</td></tr>`;
    }),
    9,
    "No player matches.",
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

export function dashboard(s: Snapshot): string {
  return render(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>TelcoinPoker admin</title><link rel="stylesheet" href="/admin/style.css"><script src="/admin/app.js" defer></script></head>
<body><main>
<header><h1>TelcoinPoker admin</h1><p class="muted" id="updated" data-live>Read only. Updated ${s.at.toISOString().slice(0, 19).replace("T", " ")} UTC, refreshes every 15 seconds.</p>
<p class="bad" id="refresh" role="status"></p></header>
<section id="alerts" data-live>${alertList(s)}</section>
<section id="tiles" data-live>${tiles(s)}</section>
<section><h2>Tables now</h2><div id="tables" data-live>${tablesView(s.server.tables)}</div><p class="muted">Amounts in chips, as players see them.</p></section>
<section><h2>Last ${DAYS_SHOWN} days</h2><div id="days" data-live>${daysView(s.data?.days ?? [])}</div><p class="muted">House bots are not counted as people.</p></section>
<section><h2>Players</h2>
<form method="get" action="/admin"><input type="search" name="q" value="${s.search}" maxlength="64" placeholder="Username or wallet address" aria-label="Search players"><button>Search</button></form>
<div id="players" data-live>${playersView(s.data?.players ?? [], s.houseBots)}</div><p class="muted">Newest first, at most ${PLAYER_LIMIT}.</p></section>
<section><h2>Test-TEL claims</h2><div id="claims" data-live>${claimsView(s.data?.claims ?? [])}</div><p class="muted">The newest ${CLAIM_LIMIT}.</p></section>
</main></body></html>`);
}
