// The /admin/chain page: how much chain activity the room makes, what moves through its contracts and what it costs in
// network fees. It reads the reader's tables only and never calls the chain.
import { z } from "zod";
import { bars, columns, type Point } from "../charts";
import type { PageModule } from "../context";
import { html, type Html } from "../html";
import { chips, count, grid, NAV, shell, tile, when } from "../layout";
import { CHART_DAYS, deployments, figures, TABLE_DAYS, type Deployment, type Figures } from "./reads";

const STALE_MS = 10 * 60_000;

const query = z.object({ vault: z.string().max(100).optional() }).catch({});

/** Sums of wei and gas can pass what a number holds exactly. */
const big = (value: string): string => BigInt(value).toLocaleString("en-US");
const wei = (value: string): string => `${big(value)} wei`;
const ratio = (part: number, whole: number): string => (whole === 0 ? "–" : (part / whole).toFixed(1));
const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`;

function progress(all: readonly Deployment[], shown: Deployment, asked: string | undefined, waiting: number, now: number): Html {
  const stale = now - shown.readAt.getTime() > STALE_MS;
  const links = all.map(({ vault }) =>
    vault === shown.vault ? html`<a href="/admin/chain?vault=${vault}" aria-current="page">${vault}</a> ` : html`<a href="/admin/chain?vault=${vault}">${vault}</a> `,
  );
  return html`<header><h1>Chain</h1>
    ${asked !== undefined && asked.toLowerCase() !== shown.vault && html`<p class="warn">Nothing is stored for the vault ${asked}.</p>`}
    ${all.length > 1 && html`<p>Deployments, by vault: ${links}</p>`}
    <p class="muted">Vault ${shown.vault}. Read up to block ${String(shown.nextBlock - 1n)}, head ${String(shown.headBlock)} when last read at ${when(shown.readAt)} UTC.
    ${waiting === 1 ? "1 transaction waits for its receipt." : `${count(waiting)} transactions wait for their receipt.`} All days are UTC. Reload the page for new figures.</p>
    ${stale && html`<p class="warn">The last read is more than 10 minutes old: these figures may be behind the chain.</p>`}
  </header>`;
}

function tiles(f: Figures): Html {
  const n = (event: string): number => f.byEvent.get(event)?.n ?? 0;
  const sum = (event: string): string => chips(f.byEvent.get(event)?.wei ?? "0");
  const claimed = f.byEvent.get("HandFeesClaimed")?.wei ?? "0";
  const moved = (label: string, event: string): Html => tile(label, count(n(event)), `${sum(event)} chips`);
  return html`<dl class="tiles">
    ${tile("Transactions", count(f.txs), "that carry an event of the room's contracts")}
    ${tile("Hands opened", count(n("HandOpened")), "since the deployment")}
    ${tile("Hands settled", count(n("HandSettled")), "since the deployment")}
    ${tile("Hands voided", count(n("HandVoided")), "since the deployment")}
    ${tile("Transactions per settled hand", ratio(f.txs, n("HandSettled")), "all transactions, also those of no hand")}
    ${tile("Events per settled hand", ratio(f.events, n("HandSettled")), "all events, also those of no hand")}
    ${tile("Rake taken at settle", sum("HandSettled"), "chips")}
    ${tile("Rake swept", sum("RakeSwept"), "chips sent to the treasury")}
    ${tile("Hand fees charged", sum("HandFeeCharged"), "chips")}
    ${tile("Hand fees refunded", sum("HandFeeRefunded"), "chips, from voided hands")}
    ${tile("Hand fees claimed", sum("HandFeesClaimed"), "chips paid to the relayer")}
    ${moved("Deposits", "Deposited")}
    ${moved("Withdrawals", "Withdrawn")}
    ${moved("Buy-ins", "BoughtIn")}
    ${moved("Seat payouts", "SeatPaid")}
    ${tile("Gas used", big(f.gas), "of the transactions with a receipt")}
    ${tile("Network fees paid", wei(f.fee), "gas used times gas price")}
    ${tile(
      "Relayer's network fees",
      f.relayer === null ? "–" : wei(f.relayer.fee),
      `against ${chips(claimed)} chips (${wei(claimed)}) of hand fees claimed; the relayer is taken to be the sender of the most transactions${f.relayer === null ? "" : `, ${f.relayer.sender}`}`,
    )}
    ${tile("Players dealt into a hand", count(f.dealt), "wallets, house bots included")}
    ${tile("Wallets that sent a transaction", count(f.senders), "nearly every one is sent by the relayer")}
  </dl>`;
}

const figure = (caption: string, chart: Html, head: Html, rows: readonly Html[]): Html =>
  html`<figure class="chart"><figcaption>${caption}</figcaption>${chart}<details class="rows"><summary>Show the numbers</summary>${grid(head, rows, 2, "Nothing to list.")}</details></figure>`;

const dayChart = (caption: string, unit: string, points: readonly Point[]): Html =>
  figure(
    caption,
    columns({ label: caption, points }),
    html`<th>Day (UTC)</th><th class="num">${unit}</th>`,
    points.map((p) => html`<tr><th>${p.key}</th><td class="num">${count(p.value)}</td></tr>`),
  );

function charts(f: Figures): Html {
  const kinds = "Transactions by kind";
  return html`<div class="charts">
    ${dayChart(`Transactions per day, last ${CHART_DAYS} days`, "Transactions", f.days.map((d) => ({ key: d.day, value: d.txs })))}
    ${dayChart(`Hands settled per day, last ${CHART_DAYS} days`, "Hands", f.days.map((d) => ({ key: d.day, value: d.settled })))}
    ${figure(
      kinds,
      bars({ label: kinds, rows: f.kinds.map((k) => ({ name: k.kind, value: k.n })) }),
      html`<th>Kind</th><th class="num">Transactions</th>`,
      f.kinds.map((k) => html`<tr><th>${k.kind}</th><td class="num">${count(k.n)}</td></tr>`),
    )}
  </div>`;
}

const COLUMNS = ["Transactions", "Hands settled", "Rake (chips)", "Hand fees charged (chips)", "Deposits (chips)", "Withdrawals (chips)", "Gas used", "Network fee (wei)", "Players dealt in"];

function dayTable(f: Figures): Html {
  const rows = f.days.slice(-TABLE_DAYS).reverse().map((d) => {
    const cells = [count(d.txs), count(d.settled), chips(d.rake), chips(d.fees), chips(d.deposits), chips(d.withdrawals), big(d.gas), big(d.fee), count(d.players)];
    return html`<tr><th>${d.day}</th>${cells.map((c) => html`<td class="num">${c}</td>`)}</tr>`;
  });
  return html`<h2>Last ${TABLE_DAYS} days</h2>
    ${f.untimed > 0 && html`<p class="muted">${plural(f.untimed, "transaction is", "transactions are")} not timed yet: counted in the totals above and in no day.</p>`}
    ${grid(html`<th>Day (UTC)</th>${COLUMNS.map((c) => html`<th class="num">${c}</th>`)}`, rows, COLUMNS.length + 1, "No days.")}`;
}

const render = (body: Html): string => shell({ title: "Chain", active: "chain", nav: NAV, body });

export const chainPage: PageModule = (app, ctx) => {
  app.get("/admin/chain", async (req, reply) => {
    const asked = query.parse(req.query).vault;
    const all = await deployments(ctx.db);
    const shown = all.find((d) => d.vault === asked?.toLowerCase()) ?? all[0];
    reply.type("text/html; charset=utf-8");
    if (shown === undefined) return reply.send(render(html`<header><h1>Chain</h1><p class="muted">The reader has not run yet.</p></header>`));
    const now = ctx.now();
    const f = await figures(ctx.db, shown.vault, now);
    return reply.send(
      render(html`${progress(all, shown, asked, f.waiting, now)}
        <section>${tiles(f)}</section>
        <section>${charts(f)}</section>
        <section>${dayTable(f)}</section>`),
    );
  });
};
