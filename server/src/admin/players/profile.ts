// The profile of one player: who they are, their chips, what the chain says, their play, claims, gifts, chat and sign-ins.
// Reads only. Actions come in as sections that other modules draw. Of the sessions only a count is read.
import { ADIRI_PRESET_ENV, type StatsPeriod } from "@telcoinpoker/shared";
import { z } from "zod";
import { toPlayerStats } from "../../stats/ratios";
import type { ActionRow } from "../actions";
import type { AdminContext, PageModule, PlayerChainState, ProfilePlayer, ProfileSection } from "../context";
import { GIFTS_SHOWN, type GiftState } from "../gifts";
import { html, type Html } from "../html";
import { amount, chips, count, grid, link, NAV, shell, when } from "../layout";
import type { ServerStatus } from "../serverStatus";
import { liveName, tableCell, type TableNumbers } from "../tables";

const HANDS_SHOWN = 25;
const MESSAGES_SHOWN = 25;
const ACTIONS_SHOWN = 25;
const PERIODS = ["7d", "30d", "all"] as const;
const PERIOD_NAME: Record<StatsPeriod, string> = { "7d": "7 days", "30d": "30 days", all: "All time" };
/** Fixed strings chosen from a checked value, never user input. */
const PERIOD_SQL: Record<StatsPeriod, string> = {
  "7d": "and f.ended_at >= now() - interval '7 days'",
  "30d": "and f.ended_at >= now() - interval '30 days'",
  all: "",
};
/** The bits of ComplianceRegistry. */
const FLAGS = [[1, "sanctioned"], [2, "blocked region"], [4, "staff"]] as const;
const NO_KEY = /^0x0{40}$/;
/** The last millisecond a Date can hold. */
const MAX_DATE_MS = 8.64e15;
const EXPLORER = (ADIRI_PRESET_ENV.TELCOIN_EXPLORER_URLS ?? "").split(",")[0] ?? "";
const UNREAD = "could not be read";

const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((a) => a.toLowerCase());
const periodSchema = z.enum(PERIODS).catch("all");

interface PlayerRecord {
  username: string;
  country: string;
  created_at: Date;
  show_on_leaderboards: boolean;
  excluded_reason: string | null;
}
type Sums = Parameters<typeof toPlayerStats>[0];
interface SumsRow {
  hands: number;
  vpip: number;
  pfr: number;
  three_bet_opp: number;
  three_bet: number;
  cbet_opp: number;
  cbet: number;
  agg_postflop: number;
  calls_postflop: number;
  saw_flop: number;
  went_to_showdown: number;
  won_at_showdown: number;
  won_when_saw_flop: number;
  net_wei: string;
  net_centi_bb: string;
}
interface HandRow {
  ended_at: Date;
  table_id: string;
  big_blind_wei: string;
  net_wei: string;
  saw_flop: boolean;
  went_to_showdown: boolean;
}
interface ClaimRow {
  amount_wei: string;
  created_at: Date;
  tx_hash: string | null;
  confirmed_at: Date | null;
  failed_at: Date | null;
}
interface GiftRecord {
  amount_wei: string;
  state: GiftState;
  tx_hash: string | null;
  created_at: Date;
}
interface MessageRow {
  body: string;
  created_at: Date;
  removed: boolean;
}

/** The same figures as playerStats of repos/stats.ts, which the dashboard may not import, but of chain hands only. */
async function sumsOf({ db }: AdminContext, address: string, period: StatsPeriod): Promise<Sums> {
  const [r] = await db.query<SumsRow>(
    `select count(*)::int as hands,
       (count(*) filter (where f.vpip))::int as vpip,
       (count(*) filter (where f.pfr))::int as pfr,
       (count(*) filter (where f.three_bet_opp))::int as three_bet_opp,
       (count(*) filter (where f.three_bet))::int as three_bet,
       (count(*) filter (where f.cbet_opp))::int as cbet_opp,
       (count(*) filter (where f.cbet))::int as cbet,
       coalesce(sum(f.agg_postflop), 0)::int as agg_postflop,
       coalesce(sum(f.calls_postflop), 0)::int as calls_postflop,
       (count(*) filter (where f.saw_flop))::int as saw_flop,
       (count(*) filter (where f.went_to_showdown))::int as went_to_showdown,
       (count(*) filter (where f.won_at_showdown))::int as won_at_showdown,
       (count(*) filter (where f.won_when_saw_flop))::int as won_when_saw_flop,
       coalesce(sum(f.net_wei), 0)::text as net_wei,
       coalesce(sum(f.net_centi_bb), 0)::text as net_centi_bb
     from player_hand_facts f join hands h using (hand_id)
     where f.address = $1 and h.source = 'chain' ${PERIOD_SQL[period]}`,
    [address],
  );
  if (r === undefined) throw new Error("the statistics query gave no row");
  return {
    hands: r.hands,
    vpip: r.vpip,
    pfr: r.pfr,
    threeBetOpp: r.three_bet_opp,
    threeBet: r.three_bet,
    cbetOpp: r.cbet_opp,
    cbet: r.cbet,
    aggPostflop: r.agg_postflop,
    callsPostflop: r.calls_postflop,
    sawFlop: r.saw_flop,
    wentToShowdown: r.went_to_showdown,
    wonAtShowdown: r.won_at_showdown,
    wonWhenSawFlop: r.won_when_saw_flop,
    netWei: BigInt(r.net_wei),
    netCentiBb: BigInt(r.net_centi_bb),
  };
}

const handsOf = ({ db }: AdminContext, address: string): Promise<HandRow[]> =>
  db.query<HandRow>(
    `select f.ended_at, h.table_id, h.big_blind_wei::text as big_blind_wei, f.net_wei::text as net_wei, f.saw_flop, f.went_to_showdown
     from player_hand_facts f join hands h using (hand_id)
     where f.address = $1 and h.source = 'chain' order by f.ended_at desc, f.hand_id limit ${HANDS_SHOWN}`,
    [address],
  );

/** The current claim and the confirmed ones set aside for a top-up. */
const claimsOf = ({ db }: AdminContext, address: string): Promise<ClaimRow[]> =>
  db.query<ClaimRow>(
    `select amount_wei::text as amount_wei, created_at, tx_hash, confirmed_at, failed_at from faucet_claims where address = $1
     union all select amount_wei::text, created_at, tx_hash, confirmed_at, null from faucet_claims_settled where address = $1
     order by created_at desc`,
    [address],
  );

async function giftsOf({ db }: AdminContext, address: string): Promise<GiftRecord[]> {
  // The dashboard makes this table at the first gift; a query of a missing table fails.
  const [table] = await db.query<{ found: boolean }>("select to_regclass('admin_gifts') is not null as found");
  if (table?.found !== true) return [];
  return db.query<GiftRecord>(
    `select amount_wei::text as amount_wei, state, tx_hash, created_at from admin_gifts where address = $1 order by created_at desc, id limit ${GIFTS_SHOWN}`,
    [address],
  );
}

async function chatOf({ db }: AdminContext, address: string): Promise<{ mutedUntil: Date | null; messages: MessageRow[] }> {
  const [mutes, messages] = await Promise.all([
    db.query<{ muted_until: Date }>("select muted_until from chat_mutes where address = $1 and muted_until > now()", [address]),
    db.query<MessageRow>(
      `select body, created_at, removed_at is not null as removed from chat_messages where address = $1 order by created_at desc, id desc limit ${MESSAGES_SHOWN}`,
      [address],
    ),
  ]);
  return { mutedUntil: mutes[0]?.muted_until ?? null, messages };
}

async function sessionsOf({ db }: AdminContext, address: string): Promise<number> {
  const [row] = await db.query<{ n: number }>("select count(*)::int as n from sessions where address = $1 and expires_at > now()", [address]);
  return row?.n ?? 0;
}

const section = (title: string, body: Html): Html => html`<section><h2>${title}</h2>${body}</section>`;
const facts = (rows: readonly (readonly [string, Html | string])[]): Html =>
  html`<dl class="facts">${rows.map(([name, value]) => html`<dt>${name}</dt><dd>${value}</dd>`)}</dl>`;
const explorer = (path: "address" | "tx", value: string): Html => html`<a href="${`${EXPLORER}/${path}/${value}`}">${value}</a>`;
const txCell = (hash: string | null): Html => html`<td class="mono">${hash === null ? "–" : explorer("tx", hash)}</td>`;

const identity = ({ houseBots }: AdminContext, address: string, p: PlayerRecord): Html =>
  section("Identity", facts([
    ["Username", p.username],
    ["Wallet address", html`<span class="mono">${address}</span>`],
    ["Country", p.country],
    ["Joined (UTC)", when(p.created_at)],
    ["On leaderboards", p.show_on_leaderboards ? "yes" : "no"],
    ["Excluded", p.excluded_reason ?? "no"],
    ["Kind", houseBots.has(address) ? "house bot" : "player"],
    ["Public profile", link(`/players/${encodeURIComponent(p.username)}`, `/players/${p.username}`)],
    ["Block explorer", html`<span class="mono">${explorer("address", address)}</span>`],
  ]));

async function chipsView(ctx: AdminContext, address: string, username: string): Promise<Html> {
  const [held, server] = await Promise.all([
    ctx.balances?.([address]).catch(() => undefined),
    ctx.status().catch((): ServerStatus => ({ ready: null, tables: null, claimWei: null })),
  ]);
  const own = held?.get(address);
  // The server's public state names a seat by username only.
  const seats = server.tables?.flatMap((t) => t.seats.filter((s) => s.username === username).map((s) => `${liveName(ctx.tableNumbers, t)}, seat ${s.seat}, stack ${chips(s.stack)}`));
  const seat = seats === undefined ? `${UNREAD}: the game server gave no answer` : seats.join("; ") || "not seated";
  return section("Chips", facts([["In wallet", amount(own?.wallet)], ["In lobby", amount(own?.lobby)], ["Seat now", seat]]));
}

function sessionKeyText({ sessionKey, sessionKeyExpiry }: PlayerChainState, now: number): Html | string {
  if (sessionKey === null) return UNREAD;
  if (NO_KEY.test(sessionKey)) return "none";
  if (sessionKeyExpiry === null) return html`<span class="mono">${sessionKey}</span>, expiry ${UNREAD}`;
  const expiry = sessionKeyExpiry * 1000;
  // The contract takes any time in the future, also one that no Date can hold.
  if (expiry > MAX_DATE_MS) return html`<span class="mono">${sessionKey}</span>, never expires`;
  return html`<span class="mono">${sessionKey}</span>, ${expiry < now ? "expired" : "expires"} ${when(new Date(expiry))} UTC`;
}

const flagsText = (flags: number | null): string =>
  flags === null ? UNREAD : FLAGS.filter(([bit]) => (flags & bit) !== 0).map(([, name]) => name).join(", ") || "none";

async function chainView(ctx: AdminContext, address: string): Promise<Html | null> {
  if (ctx.playerChain === undefined) return null;
  const state = await ctx.playerChain(address).catch(() => null);
  if (state === null) return section("On the chain", html`<p class="warn">The chain ${UNREAD}.</p>`);
  return section("On the chain", facts([
    ["Session key", sessionKeyText(state, ctx.now())],
    ["Compliance flags", flagsText(state.flags)],
    ["Money in", state.paused === null ? UNREAD : state.paused ? "paused" : "open"],
  ]));
}

function statsView(address: string, period: StatsPeriod, sums: Sums): Html {
  const stats = toPlayerStats(sums);
  const percent = (v: number | null): string => (v === null ? "–" : `${(v * 100).toFixed(1)}%`);
  const number = (v: number | null): string => (v === null ? "–" : String(v));
  const tab = (p: StatsPeriod): Html => {
    const href = `/admin/players/${address}?period=${p}`;
    return p === period ? html`<a href="${href}" aria-current="page">${PERIOD_NAME[p]}</a>` : link(href, PERIOD_NAME[p]);
  };
  return section("Statistics", html`<nav class="tabs" aria-label="Period">${PERIODS.map(tab)}</nav>${facts([
    ["Hands", count(stats.hands)],
    ["Net result (chips)", chips(stats.netWei)],
    ["BB/100", number(stats.bb100)],
    ["VPIP", percent(stats.vpip)],
    ["PFR", percent(stats.pfr)],
    ["3-bet", percent(stats.threeBet)],
    ["C-bet", percent(stats.cbet)],
    ["WTSD", percent(stats.wtsd)],
    ["W$SD", percent(stats.wsd)],
    ["WWSF", percent(stats.wwsf)],
    ["AF", number(stats.af)],
  ])}`);
}

const yesNo = (v: boolean): string => (v ? "yes" : "no");

const handsView = (rows: readonly HandRow[], numbers: TableNumbers): Html =>
  section("Last hands", grid(
    html`<th>Time (UTC)</th><th>Table</th><th class="num">Big blind</th><th class="num">Net</th><th>Saw the flop</th><th>Showdown</th>`,
    rows.map((h) => html`<tr><td>${when(h.ended_at)}</td><td>${tableCell(numbers, h.table_id)}</td><td class="num">${chips(h.big_blind_wei)}</td><td class="num">${chips(h.net_wei)}</td><td>${yesNo(h.saw_flop)}</td><td>${yesNo(h.went_to_showdown)}</td></tr>`),
    6,
    "No hands yet.",
  ));

const claimState = (c: ClaimRow): Html => {
  if (c.confirmed_at !== null) return html`<td class="good">confirmed</td>`;
  return c.failed_at !== null ? html`<td class="bad">failed</td>` : html`<td class="warn">not confirmed yet</td>`;
};

const claimsView = (rows: readonly ClaimRow[]): Html =>
  section("Test-TEL claims", grid(
    html`<th>Asked at (UTC)</th><th class="num">Chips</th><th>State</th><th>Transaction</th>`,
    rows.map((c) => html`<tr><td>${when(c.created_at)}</td><td class="num">${chips(c.amount_wei)}</td>${claimState(c)}${txCell(c.tx_hash)}</tr>`),
    4,
    "none",
  ));

const GIFT_TEXT: Record<GiftState, string> = {
  reserved: "being sent",
  sent: "on its way",
  confirmed: "arrived",
  failed: "refused by the wallet",
  cancelled: "not sent",
  replaced: "probably not sent",
};

const giftsView = (rows: readonly GiftRecord[]): Html =>
  section("Gifts of chips", grid(
    html`<th>Time (UTC)</th><th class="num">Chips</th><th>State</th><th>Transaction</th>`,
    rows.map((g) => html`<tr><td>${when(g.created_at)}</td><td class="num">${chips(g.amount_wei)}</td><td>${GIFT_TEXT[g.state]}</td>${txCell(g.tx_hash)}</tr>`),
    4,
    "none",
  ));

const chatView = ({ mutedUntil, messages }: { mutedUntil: Date | null; messages: readonly MessageRow[] }): Html =>
  section("Chat", html`<p>${mutedUntil === null ? "Not muted." : `Muted until ${when(mutedUntil)} UTC.`}</p>${grid(
    html`<th>Time (UTC)</th><th>Message</th><th>State</th>`,
    messages.map((m) => html`<tr><td>${when(m.created_at)}</td><td class="wrap">${m.body}</td><td class="${m.removed ? "warn" : ""}">${m.removed ? "removed" : "shown"}</td></tr>`),
    3,
    "No messages.",
  )}`);

async function actionsView(ctx: AdminContext, address: string): Promise<Html | null> {
  if (ctx.actions === null) return null;
  const rows: ActionRow[] | null = await ctx.actions.list(address, ACTIONS_SHOWN).catch(() => null);
  return section("Operator actions", grid(
    html`<th>Time (UTC)</th><th>Operator</th><th>Action</th><th>Detail</th>`,
    (rows ?? []).map((a) => html`<tr><td>${when(a.at)}</td><td>${a.operator}</td><td>${a.kind}</td><td class="wrap">${a.detail}</td></tr>`),
    4,
    rows === null ? `The log ${UNREAD}.` : "none",
  ));
}

const command = (text: string): Html => html`<div class="scroll"><p class="mono">${text}</p></div>`;

const keySteps = (address: string): Html =>
  section("Steps that need a key", html`<p>These run on the operator's machine with the compliance or operator key, never from this page. A flag stops money coming in for this address, never money going out. A pause stops money coming in for everybody.</p>
    ${command(`npm run launch:flag -- --address ${address} --flags blocked-region`)}
    ${command(`npm run launch:flag -- --address ${address} --flags none`)}
    ${command("npm run launch:pause")}
    ${command("npm run launch:status")}`);

const added = (ctx: AdminContext, part: ProfileSection, player: ProfilePlayer, query: Readonly<Record<string, string>>): Promise<Html> =>
  // Through then(), so that a section that throws at once is caught like one that rejects.
  Promise.resolve()
    .then(() => part(ctx, player, query))
    .catch(() => html`<section><p class="bad">Sorry, this part could not be shown.</p></section>`);

const page = (title: string, body: Html): string => shell({ title, active: "players", nav: NAV, body });

export function profilePage(sections: readonly ProfileSection[] = []): PageModule {
  return (app, ctx) => {
    app.get<{ Params: { address: string } }>("/admin/players/:address", async (req, reply) => {
      reply.type("text/html; charset=utf-8");
      const parsed = addressSchema.safeParse(req.params.address);
      const [player] = parsed.success
        ? await ctx.db.query<PlayerRecord>("select username, country, created_at, show_on_leaderboards, excluded_reason from players where address = $1", [parsed.data])
        : [];
      if (!parsed.success || player === undefined) {
        return reply.code(404).send(page("No such player", html`<header><h1>No such player</h1></header><p>No registered player has this wallet address.</p><p>${link("/admin/players", "All players")}</p>`));
      }
      const address = parsed.data;
      // A field given twice is a list; a section gets plain strings only.
      const query = Object.fromEntries(Object.entries(req.query as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
      const period = periodSchema.parse(query.period);
      const about: ProfilePlayer = { address, username: player.username, excludedReason: player.excluded_reason };

      const [held, chain, others, sums, hands, claims, gifts, chat, sessions, actions] = await Promise.all([
        chipsView(ctx, address, player.username),
        chainView(ctx, address),
        Promise.all(sections.map((part) => added(ctx, part, about, query))),
        sumsOf(ctx, address, period),
        handsOf(ctx, address),
        claimsOf(ctx, address),
        giftsOf(ctx, address),
        chatOf(ctx, address),
        sessionsOf(ctx, address),
        actionsView(ctx, address),
      ]);

      return reply.send(page(`${player.username}, player`, html`<header><h1>${player.username}</h1><p>${link("/admin/players", "All players")}</p></header>
        ${identity(ctx, address, player)}${held}${chain}${others}${statsView(address, period, sums)}${handsView(hands, ctx.tableNumbers)}${claimsView(claims)}${giftsView(gifts)}${chatView(chat)}
        ${section("Sign-ins", facts([["Sessions not expired", count(sessions)]]))}${actions}${keySteps(address)}`));
    });
  };
}
