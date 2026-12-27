// The player list of the admin dashboard: every registered player, searched, filtered and ordered, as a page and as a CSV
// download. Selects only. Hands count only when they were played on the chain.
import { z } from "zod";
import type { Held } from "../balances";
import type { AdminContext, PageModule } from "../context";
import { html, type Html } from "../html";
import { amount, chips, count, grid, link, NAV, shell, when } from "../layout";
import type { LiveTable } from "../serverStatus";
import { tableInText } from "../tables";

const PER_PAGE = 50;
const CSV_LIMIT = 10_000;
const PATH = "/admin/players";

const FILTERS = {
  all: "All",
  seated: "Seated now",
  played24h: "Played in 24 hours",
  played7d: "Played in 7 days",
  new7d: "Joined in 7 days",
  never: "Never dealt into a hand",
  "claim-stuck": "Test-TEL claim stuck",
  "claim-failed": "Test-TEL claim failed",
  excluded: "Excluded",
  muted: "Muted in chat",
  bots: "House bots",
} as const;
type Filter = keyof typeof FILTERS;

// Each order ends at the address, so that a page boundary never repeats or drops a player.
const SORTS = {
  newest: { label: "Newest", order: "p.created_at desc, p.address" },
  "last-hand": { label: "Last hand", order: "d.last_hand_at desc nulls last, p.address" },
  hands: { label: "Hands", order: "coalesce(d.hands, 0) desc, p.address" },
  net: { label: "Net result", order: "coalesce(d.net, 0) desc, p.address" },
  name: { label: "Name", order: "p.username_key, p.address" },
} as const;
type Sort = keyof typeof SORTS;

const keys = <K extends string>(record: Record<K, unknown>): K[] => Object.keys(record) as K[];

const querySchema = z.object({
  q: z.string().trim().max(64).default(""),
  filter: z.enum(keys(FILTERS)).default("all"),
  sort: z.enum(keys(SORTS)).default("newest"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});
type Query = z.output<typeof querySchema>;

interface Row {
  address: string;
  username: string;
  username_key: string;
  country: string;
  created_at: Date;
  excluded_reason: string | null;
  muted: boolean;
  hands: number;
  net_wei: string;
  last_hand_at: Date | null;
}

const CHAIN_HAND = "exists (select 1 from player_hand_facts f join hands h using (hand_id) where f.address = p.address and h.source = 'chain'";
const CLAIM = "exists (select 1 from faucet_claims c where c.address = p.address and";
const MUTED = "exists (select 1 from chat_mutes m where m.address = p.address and m.muted_until > now())";

/** The search and the filter as SQL over `players p`, with the values it names. An unused value would be refused. */
function where({ q, filter }: Query, bots: readonly string[], seatedNames: readonly string[]): { sql: string; values: unknown[] } {
  const values: unknown[] = [];
  const value = (v: unknown): string => `$${values.push(v)}`;
  const parts: string[] = [];
  if (q !== "") {
    const text = `lower(${value(q)}::text)`;
    // strpos and starts_with know no wildcards.
    parts.push(`(strpos(p.username_key, ${text}) > 0 or starts_with(p.address, ${text}))`);
  }
  const conditions: Record<Filter, () => string | null> = {
    all: () => null,
    seated: () => `p.username_key = any(${value(seatedNames)}::text[])`,
    played24h: () => `${CHAIN_HAND} and f.ended_at >= now() - interval '24 hours')`,
    played7d: () => `${CHAIN_HAND} and f.ended_at >= now() - interval '7 days')`,
    new7d: () => "p.created_at >= now() - interval '7 days'",
    never: () => `not ${CHAIN_HAND})`,
    // The overview's rule for a stuck claim (queries.ts).
    "claim-stuck": () => `${CLAIM} c.confirmed_at is null and c.failed_at is null and c.created_at < now() - interval '10 minutes')`,
    "claim-failed": () => `${CLAIM} c.failed_at is not null)`,
    excluded: () => "p.excluded_reason is not null",
    muted: () => MUTED,
    bots: () => `p.address = any(${value(bots)}::text[])`,
  };
  const condition = conditions[filter]();
  if (condition !== null) parts.push(condition);
  return { sql: parts.length > 0 ? `where ${parts.join(" and ")}` : "", values };
}

/** `tables` is read only for the seated filter; null means the game server gave no list, and then nobody is found. */
const seatedNames = (tables: LiveTable[] | null): string[] => (tables ?? []).flatMap((t) => t.seats.map((s) => s.username.toLowerCase()));

function rows(ctx: AdminContext, query: Query, tables: LiveTable[] | null, limit: number, offset: number): Promise<Row[]> {
  const { sql, values } = where(query, [...ctx.houseBots], seatedNames(tables));
  const next = values.length;
  return ctx.db.query<Row>(
    `with d as (
       select f.address, count(*)::int as hands, sum(f.net_wei) as net, max(f.ended_at) as last_hand_at
       from player_hand_facts f join hands h using (hand_id) where h.source = 'chain' group by f.address
     )
     select p.address, p.username, p.username_key, p.country, p.created_at, p.excluded_reason, ${MUTED} as muted,
            coalesce(d.hands, 0) as hands, coalesce(d.net, 0)::text as net_wei, d.last_hand_at
     from players p left join d on d.address = p.address ${sql}
     order by ${SORTS[query.sort].order} limit $${next + 1}::int offset $${next + 2}::int`,
    [...values, limit, offset],
  );
}

async function totals(ctx: AdminContext, query: Query, tables: LiveTable[] | null): Promise<{ total: number; bots: number }> {
  const bots = [...ctx.houseBots];
  const { sql, values } = where(query, bots, seatedNames(tables));
  const [row] = await ctx.db.query<{ total: number; bots: number }>(
    `select count(*)::int as total, (count(*) filter (where p.address = any($${values.length + 1}::text[])))::int as bots from players p ${sql}`,
    [...values, bots],
  );
  return row ?? { total: 0, bots: 0 };
}

const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;

const foundText = (filter: Filter, { total, bots }: { total: number; bots: number }): string => {
  if (filter === "bots") return plural(total, "house bot");
  if (bots > 0) return `${plural(total - bots, "player")} and ${plural(bots, "house bot")}`;
  if (filter === "all") return plural(total, "player");
  return `${plural(total, "player")} ${total === 1 ? "matches" : "match"}`;
};

/** Without the page, which the caller adds: a download is all of them. */
const keep = ({ q, filter, sort }: Query): Record<string, string> => ({ q, filter, sort });

function form({ q, filter, sort }: Query): Html {
  const options = <K extends string>(names: readonly K[], label: (name: K) => string, chosen: K): Html[] =>
    names.map((name) => html`<option value="${name}"${name === chosen && html` selected`}>${label(name)}</option>`);
  return html`<form class="filters" method="get" action="${PATH}">
    <label>Username or wallet address<input type="search" name="q" value="${q}" maxlength="64"></label>
    <label>Show<select name="filter">${options(keys(FILTERS), (f) => FILTERS[f], filter)}</select></label>
    <label>Order by<select name="sort">${options(keys(SORTS), (s) => SORTS[s].label, sort)}</select></label>
    <button>Show</button></form>`;
}

function table(ctx: AdminContext, found: readonly Row[], tables: LiveTable[] | null, held: ReadonlyMap<string, Held>): Html {
  const seats = new Map((tables ?? []).flatMap((t) => t.seats.map((s) => [s.username.toLowerCase(), t.id] as const)));
  return grid(
    html`<th>Username</th><th>Marks</th><th>Country</th><th>Joined (UTC)</th><th class="num">Hands</th><th class="num">Net</th><th>Last hand (UTC)</th><th class="num">In wallet</th><th class="num">In lobby</th><th>Wallet address</th>`,
    found.map((p) => {
      const seatedAt = seats.get(p.username_key);
      const marks = [
        ctx.houseBots.has(p.address) && "house bot",
        p.excluded_reason !== null && `excluded: ${p.excluded_reason}`,
        p.muted && "muted",
        seatedAt !== undefined && `seated at ${tableInText(ctx.tableNumbers, seatedAt)}`,
      ].filter(Boolean).join(", ");
      const own = held.get(p.address);
      return html`<tr><th>${link(`${PATH}/${p.address}`, p.username)}</th><td>${marks}</td><td>${p.country}</td><td>${when(p.created_at)}</td>
        <td class="num">${count(p.hands)}</td><td class="num">${chips(p.net_wei)}</td><td>${when(p.last_hand_at)}</td>
        <td class="num">${amount(own?.wallet)}</td><td class="num">${amount(own?.lobby)}</td><td class="mono">${p.address}</td></tr>`;
    }),
    10,
    "No player to list.",
  );
}

const CSV_HEAD = ["username", "address", "country", "joined", "hands", "net result (wei)", "last hand", "excluded reason", "muted", "house bot"];

/** A spreadsheet runs a cell that starts like a formula. The numeric columns are ours, and a loss must stay a number. */
const guarded = (text: string): string => (/^[=+\-@]/.test(text) ? `'${text}` : text);
const quoted = (cell: string): string => (/[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

const csvLine = (ctx: AdminContext, p: Row): string[] => [
  guarded(p.username),
  p.address,
  guarded(p.country),
  p.created_at.toISOString(),
  String(p.hands),
  p.net_wei,
  p.last_hand_at?.toISOString() ?? "",
  p.excluded_reason ?? "",
  p.muted ? "yes" : "",
  ctx.houseBots.has(p.address) ? "yes" : "",
];

// The search stays out of the log because app.ts logs no request line at all.
/** `csvLimit` is the most rows a download holds. */
export const playersPageWith = (csvLimit: number): PageModule => (app, ctx) => {
  app.get(PATH, async (req, reply) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).type("text/plain").send("Invalid search.");
    const query = parsed.data;
    const { tables } = await ctx.status();
    const unreadSeats = query.filter === "seated" && tables === null;
    const [found, sums] = await Promise.all([rows(ctx, query, tables, PER_PAGE, (query.page - 1) * PER_PAGE), totals(ctx, query, tables)]);
    // A chain that cannot be read leaves dashes, not an error page.
    const held = (await ctx.balances?.(found.map((p) => p.address)).catch(() => undefined)) ?? new Map<string, Held>();
    const to = (page: number, text: string): Html => link(`${PATH}?${new URLSearchParams({ ...keep(query), page: String(page) })}`, text);
    const heading = unreadSeats ? "Who sits at a table could not be read: the game server gave no list, so nobody is listed." : foundText(query.filter, sums);
    // app.js, which every page loads, writes to #refresh.
    return reply.type("text/html; charset=utf-8").send(shell({ title: "Players", active: "players", nav: NAV, body: html`
<header><h1>Players</h1><p class="bad" id="refresh" role="status"></p></header>
<section>${form(query)}
<p>${heading}</p>
${!unreadSeats && tables === null && html`<p class="warn">Who sits at a table could not be read, so no player is marked as seated.</p>`}
${table(ctx, found, tables, held)}
<p class="pages">${query.page > 1 && to(query.page - 1, "Previous")}${query.page * PER_PAGE < sums.total && to(query.page + 1, "Next")}${link(`${PATH}.csv?${new URLSearchParams(keep(query))}`, "Download this list as CSV")}</p>
<p class="muted">${PER_PAGE} players a page. Amounts in chips. A dash is a balance that is not shown or could not be read.</p></section>` }));
  });

  app.get(`${PATH}.csv`, async (req, reply) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).type("text/plain").send("Invalid search.");
    const query = parsed.data;
    const tables = query.filter === "seated" ? (await ctx.status()).tables : null;
    // A file with a header and no rows would read as "nobody sits".
    if (query.filter === "seated" && tables === null) return reply.code(503).type("text/plain").send("Who sits at a table could not be read. Try again.");
    // One row more than the limit, to tell a full file from a cut one.
    const found = await rows(ctx, query, tables, csvLimit + 1, 0);
    if (found.length > csvLimit) return reply.code(422).type("text/plain").send(`More than ${count(csvLimit)} players match. Narrow the search or the filter, then download again.`);
    const file = `players-${new Date(ctx.now()).toISOString().slice(0, 10)}.csv`;
    return reply
      .type("text/csv; charset=utf-8")
      .header("content-disposition", `attachment; filename="${file}"`)
      .send([CSV_HEAD, ...found.map((p) => csvLine(ctx, p))].map((line) => `${line.map(quoted).join(",")}\r\n`).join(""));
  });
};

export const playersPage: PageModule = playersPageWith(CSV_LIMIT);
