// The ecosystem page: figures and charts about the whole room. Selects only. A person is a registered player that is not
// a house bot, a hand counts only when it came from the chain, and days and weeks are UTC.
import type { Db } from "../db/types";
import { bars, columns, type Bar, type Point } from "./charts";
import type { AdminContext, PageModule } from "./context";
import { html, type Html } from "./html";
import { amount, chips, count, grid, NAV, shell, tile } from "./layout";
import { tableLabel, type TableNumbers } from "./tables";

const CHART_DAYS = 90;
const TABLE_DAYS = 30;
const COUNTRIES_SHOWN = 10;
const COHORTS = 8;
const DAY_MS = 86_400_000;

/** The overview's rule (queries.ts): the current rows and the confirmed ones set aside for a top-up. */
const ALL_CLAIMS = `(select address, amount_wei, confirmed_at from faucet_claims
  union all select address, amount_wei, confirmed_at from faucet_claims_settled)`;
/**
 * A person's hands, one row per hand and person. $1 is the house bots. A bound on the time goes in here, on the column
 * itself, so that its index can serve.
 */
const playedSql = (bound = ""): string => `(select f.address, (f.ended_at at time zone 'UTC')::date as day from player_hand_facts f
  join hands h using (hand_id) join players p on p.address = f.address
  where h.source = 'chain' and f.address <> all($1::text[]) ${bound})`;
const HAND_DAY = "(ended_at at time zone 'UTC')::date";

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

interface Totals {
  today: number;
  week: number;
  month: number;
  registered: number;
  hands: number;
  claimed: number;
  played: number;
  twice: number;
  claims: number;
  claimedWei: string;
}

interface Cohort {
  week: string;
  people: number;
  /** By weeks after the sign-up week; null when that week has not started. */
  active: (number | null)[];
}

async function read(db: Db, houseBots: ReadonlySet<string>, now: number) {
  const bots = [...houseBots];
  const today = isoDay(now);
  const todayMs = Date.parse(today);
  const chartDays = Array.from({ length: CHART_DAYS }, (_, i) => isoDay(todayMs - (CHART_DAYS - 1 - i) * DAY_MS));
  const from = chartDays[0] ?? today;
  /** The first moment of the UTC day `ago` days before today; a negative number is after today. */
  const dayStart = (ago: number): string => new Date(todayMs - ago * DAY_MS).toISOString();
  const tomorrow = dayStart(-1);
  // Weeks start on Monday.
  const thisWeek = todayMs - ((new Date(todayMs).getUTCDay() + 6) % 7) * DAY_MS;
  const weeks = Array.from({ length: COHORTS }, (_, i) => thisWeek - (COHORTS - 1 - i) * 7 * DAY_MS);

  const byDay = async (sql: string, params: unknown[]): Promise<Point[]> => {
    const rows = await db.query<{ day: string; n: number }>(sql, params);
    const found = new Map(rows.map((r) => [r.day, r.n]));
    return chartDays.map((key) => ({ key, value: found.get(key) ?? 0 }));
  };

  const [totals, played, hands, signups, tables, countries, sizes, returned, gifted] = await Promise.all([
    db.query<Totals>(
      `with played as ${playedSql()}, per_person as (select address, count(distinct day) as days from played group by address),
         claims as ${ALL_CLAIMS}
       select
         (select count(distinct address) from ${playedSql("and f.ended_at >= $2::timestamptz and f.ended_at < $5::timestamptz")} d)::int as "today",
         (select count(distinct address) from ${playedSql("and f.ended_at >= $3::timestamptz and f.ended_at < $5::timestamptz")} w)::int as "week",
         (select count(distinct address) from ${playedSql("and f.ended_at >= $4::timestamptz and f.ended_at < $5::timestamptz")} m)::int as "month",
         (select count(*) from players where address <> all($1::text[]))::int as "registered",
         (select count(*) from hands where source = 'chain')::int as "hands",
         (select count(*) from players p where p.address <> all($1::text[])
           and exists (select 1 from claims c where c.address = p.address and c.confirmed_at is not null))::int as "claimed",
         (select count(*) from per_person)::int as "played",
         (select count(*) from per_person where days >= 2)::int as "twice",
         (select count(*) from claims)::int as "claims",
         (select coalesce(sum(amount_wei), 0) from claims where confirmed_at is not null)::text as "claimedWei"`,
      [bots, dayStart(0), dayStart(6), dayStart(29), tomorrow],
    ),
    byDay(`select to_char(day, 'YYYY-MM-DD') as day, count(distinct address)::int as n from ${playedSql("and f.ended_at >= $2::timestamptz")} f group by 1`, [bots, dayStart(CHART_DAYS - 1)]),
    byDay(`select to_char(${HAND_DAY}, 'YYYY-MM-DD') as day, count(*)::int as n from hands where source = 'chain' and ended_at >= $1::timestamptz group by 1`, [dayStart(CHART_DAYS - 1)]),
    byDay(
      `select to_char((created_at at time zone 'UTC')::date, 'YYYY-MM-DD') as day, count(*)::int as n from players
       where address <> all($1::text[]) and created_at >= $2::timestamptz group by 1`,
      [bots, dayStart(CHART_DAYS - 1)],
    ),
    db.query<{ table_id: string; n: number }>(
      `select table_id, count(*)::int as n from hands where source = 'chain' and ended_at >= $1::timestamptz and ended_at < $2::timestamptz
       group by table_id order by n desc, table_id`,
      [dayStart(TABLE_DAYS - 1), tomorrow],
    ),
    db.query<{ country: string; n: number }>(
      "select country, count(*)::int as n from players where address <> all($1::text[]) group by country order by n desc, country",
      [bots],
    ),
    db.query<{ week: string; n: number }>(
      `select to_char(date_trunc('week', created_at at time zone 'UTC'), 'YYYY-MM-DD') as week, count(*)::int as n from players
       where address <> all($1::text[]) group by 1`,
      [bots],
    ),
    db.query<{ week: string; k: number; n: number }>(
      `with joined as (
         select address, date_trunc('week', created_at at time zone 'UTC')::date as week from players where address <> all($1::text[])
       )
       select to_char(j.week, 'YYYY-MM-DD') as week, (f.day - j.week) / 7 as k, count(distinct f.address)::int as n
       from joined j join ${playedSql("and f.ended_at >= $2::timestamptz")} f on f.address = j.address and f.day >= j.week group by 1, 2`,
      // No week that is shown can hold a hand from before the oldest of them.
      [bots, new Date(thisWeek - (COHORTS - 1) * 7 * DAY_MS).toISOString()],
    ),
    giftedWei(db),
  ]);
  const [t] = totals;
  if (t === undefined) throw new Error("the ecosystem totals query gave no row");

  const cohorts: Cohort[] = weeks.map((start) => {
    const week = isoDay(start);
    return {
      week,
      people: sizes.find((s) => s.week === week)?.n ?? 0,
      active: Array.from({ length: COHORTS }, (_, k) => (start + k * 7 * DAY_MS > todayMs ? null : (returned.find((r) => r.week === week && r.k === k)?.n ?? 0))),
    };
  });
  return { totals: t, played, hands, signups, tables, countries, cohorts, gifted };
}

/** The gift table is made on the first use of gifts, so it may not be there. */
async function giftedWei(db: Db): Promise<string> {
  const [found] = await db.query<{ found: boolean }>("select to_regclass('admin_gifts') is not null as found");
  if (!found?.found) return "0";
  const [row] = await db.query<{ wei: string }>("select coalesce(sum(amount_wei), 0)::text as wei from admin_gifts where state = 'confirmed'");
  return row?.wei ?? "0";
}

type Data = Awaited<ReturnType<typeof read>>;
/** Undefined: not shown. Null: could not be read. */
type Held = { vault: bigint; ledger: bigint } | null | undefined;

function tiles({ totals: t, gifted }: Data, held: Held): Html {
  const chipNote = (what: string): string => (held === undefined ? "not shown" : held === null ? "could not be read" : what);
  return html`<dl class="tiles">
    ${tile("Played today", count(t.today), "people, this UTC day")}
    ${tile("Played, last 7 days", count(t.week), "people, today included")}
    ${tile("Played, last 30 days", count(t.month), "people, today included")}
    ${tile("Registered people", count(t.registered), "house bots not counted")}
    ${tile("Hands in all", count(t.hands), "settled on chain")}
    ${tile("Chips in lobby balances", amount(held?.vault), chipNote("held by the vault"))}
    ${tile("Chips at the tables", amount(held?.ledger), chipNote("stacks, pots, rake and fees"))}
    ${tile("Test TEL claimed", chips(t.claimedWei), `chips from confirmed transfers; ${count(t.claims)} claims in all`)}
    ${tile("Test TEL given as gifts", chips(gifted), "chips from confirmed gifts")}
  </dl>`;
}

const figure = (caption: string, chart: Html, head: Html, rows: readonly Html[], cols: number): Html =>
  html`<figure class="chart"><figcaption>${caption}</figcaption>${chart}<details class="rows"><summary>Show the numbers</summary>${grid(head, rows, cols, "Nothing to list.")}</details></figure>`;

const dayChart = (caption: string, unit: string, points: readonly Point[]): Html =>
  figure(
    caption,
    columns({ label: caption, points }),
    html`<th>Day (UTC)</th><th class="num">${unit}</th>`,
    points.map((p) => html`<tr><th>${p.key}</th><td class="num">${count(p.value)}</td></tr>`),
    2,
  );

const barChart = (caption: string, what: string, unit: string, rows: readonly Bar[]): Html =>
  figure(
    caption,
    bars({ label: caption, rows }),
    html`<th>${what}</th><th class="num">${unit}</th>`,
    rows.map((r) => html`<tr><th>${r.name}</th><td class="num">${count(r.value)}</td></tr>`),
    2,
  );

/** A table's id is "<deployment>:<number>". The deployment is named only when two of them share a number. */
function tableBars(tables: Data["tables"], numbers: TableNumbers): Bar[] {
  const number = (id: string): string => id.slice(id.lastIndexOf(":") + 1);
  return tables.map(({ table_id, n }) => {
    const shared = tables.filter((t) => number(t.table_id) === number(table_id)).length > 1;
    return { name: `${tableLabel(numbers, Number(number(table_id)))}${shared ? ` (${table_id.slice(0, 8)})` : ""}`, value: n };
  });
}

function countryBars(countries: Data["countries"]): Bar[] {
  const rows = countries.slice(0, COUNTRIES_SHOWN).map((c) => ({ name: c.country, value: c.n }));
  const rest = countries.slice(COUNTRIES_SHOWN).reduce((sum, c) => sum + c.n, 0);
  return rest > 0 ? [...rows, { name: "Other", value: rest }] : rows;
}

const percent = (part: number, whole: number): string => `${whole === 0 ? 0 : Math.round((part / whole) * 100)}%`;

function steps({ totals: t }: Data): Html {
  const rows = [
    { name: "Registered", value: t.registered },
    { name: "Claimed test TEL", value: t.claimed },
    { name: "Played a hand", value: t.played },
    { name: "Played on two days", value: t.twice },
  ].map((r) => ({ ...r, note: percent(r.value, t.registered) }));
  const caption = "Steps: how far registered people got, since the start";
  return figure(
    caption,
    bars({ label: caption, rows }),
    html`<th>Step</th><th class="num">Share of registered</th><th class="num">People</th>`,
    rows.map((r) => html`<tr><th>${r.name}</th><td class="num">${r.note}</td><td class="num">${count(r.value)}</td></tr>`),
    3,
  );
}

function heat(active: number | null, people: number): Html {
  if (active === null) return html`<td></td>`;
  if (people === 0) return html`<td class="heat">–</td>`;
  const quartile = Math.ceil((active / people) * 4);
  return html`<td class="${quartile === 0 ? "heat" : `heat h${quartile}`}">${percent(active, people)}</td>`;
}

const retention = (cohorts: readonly Cohort[]): Html =>
  grid(
    html`<th>Week of</th><th class="num">People</th>${Array.from({ length: COHORTS }, (_, k) => html`<th class="num">Week ${k}</th>`)}`,
    cohorts.map((c) => html`<tr><th>${c.week}</th><td class="num">${count(c.people)}</td>${c.active.map((n) => heat(n, c.people))}</tr>`),
    COHORTS + 2,
    "No data yet.",
  );

function page(data: Data, held: Held, numbers: TableNumbers): string {
  return shell({ title: "Ecosystem", active: "ecosystem", nav: NAV, body: html`
<header><h1>Ecosystem</h1><p class="muted">All days and weeks are UTC. Reload the page for new figures.</p></header>
<section>${tiles(data, held)}</section>
<section><div class="charts">
${dayChart(`People who played, per day, last ${CHART_DAYS} days`, "People", data.played)}
${dayChart(`Hands per day, last ${CHART_DAYS} days`, "Hands", data.hands)}
${dayChart(`New players per day, last ${CHART_DAYS} days`, "New players", data.signups)}
${barChart(`Hands per table, last ${TABLE_DAYS} days`, "Table", "Hands", tableBars(data.tables, numbers))}
${barChart(`Players by country: the ${COUNTRIES_SHOWN} countries with the most registered people`, "Country", "People", countryBars(data.countries))}
${steps(data)}
</div></section>
<section><h2>Retention</h2>${retention(data.cohorts)}<p class="muted">The last ${COHORTS} sign-up weeks, each from its Monday. Week 0 is the sign-up week: a cell is the share of that week's people who played in that week after it.</p></section>` });
}

const systemChips = async ({ systemChips: readChips }: AdminContext): Promise<Held> => (readChips === undefined ? undefined : readChips().catch(() => null));

export const ecosystemPage: PageModule = (app, ctx) => {
  app.get("/admin/ecosystem", async (_req, reply) => {
    const [data, held] = await Promise.all([read(ctx.db, ctx.houseBots, ctx.now()), systemChips(ctx)]);
    return reply.type("text/html; charset=utf-8").send(page(data, held, ctx.tableNumbers));
  });
};
