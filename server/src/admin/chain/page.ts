// The /admin/chain page: how much chain activity the room makes, what moves through its contracts and what it costs in
// network fees. It reads the reader's tables only and never calls the chain.
import { z } from "zod";
import { bars, columns, type Point } from "../charts";
import type { PageModule } from "../context";
import { html, type Html } from "../html";
import { chips, count, grid, NAV, shell, tile, when } from "../layout";
import { CHART_DAYS, deployments, figures, TABLE_DAYS, type Deployment, type Figures } from "./reads";
import { tableCell, type TableNumbers } from "../tables";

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
  const weiOf = (event: string): bigint => BigInt(f.byEvent.get(event)?.wei ?? "0");
  const unclaimed = weiOf("HandFeeCharged") - weiOf("HandFeeRefunded") - BigInt(claimed);
  const receipts = f.txs - f.waiting;
  const covered = `of the ${plural(receipts, "transaction", "transactions")} with a receipt`;
  // The average fee times transactions per settled hand, multiplied out so that it is rounded once, to the nearest wei.
  const perSettled = BigInt(receipts) * BigInt(n("HandSettled"));
  const feePerSettled = perSettled === 0n ? "–" : wei(String((BigInt(f.fee) * BigInt(f.txs) + perSettled / 2n) / perSettled));
  const relayer = f.relayer?.sender;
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
    ${tile("Gas used", big(f.gas), covered)}
    ${tile("Network fees paid", wei(f.fee), `gas used times gas price, ${covered}`)}
    <div><dt>${"Relayer's network fees"}</dt><dd class="value">${f.relayer === null ? "–" : wei(f.relayer.fee)}</dd><dd class="muted">of the relayer's ${plural(f.relayer?.n ?? 0, "transaction", "transactions")} with a receipt, against ${chips(claimed)} chips (${wei(claimed)}) of hand fees claimed; the relayer is taken to be the sender of the most transactions${
      relayer !== undefined && html`, <span title="${relayer}">${relayer.slice(0, 6)}…${relayer.slice(-4)}</span>`
    }${f.waiting > 0 && ". The hand fees claimed cover all transactions, so the two are not comparable until every receipt is read"}</dd></div>
    ${tile("Players dealt into a hand", count(f.dealt), "wallets, house bots included")}
    ${tile("Wallets that sent a transaction", count(f.senders), "nearly every transaction is sent by the relayer")}
    ${tile("Network fee per transaction", f.feeAverage === null ? "–" : wei(f.feeAverage), `average ${covered}`)}
    ${tile("Network fee per settled hand", feePerSettled, `the average fee times the transactions per settled hand, ${covered}`)}
    ${tile("Hand fee per hand", n("HandStarted") === 0 ? "–" : chips(String(weiOf("HandFeeCharged") / BigInt(n("HandStarted")))), "chips charged, divided by hands started")}
    ${tile("Hand fees not yet claimed", chips(String(unclaimed < 0n ? 0n : unclaimed)), "chips charged, less those refunded and claimed; this includes the fees held for hands that are still open")}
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

const headings = (first: string, rest: readonly string[]): Html => html`<th>${first}</th>${rest.map((c) => html`<th class="num">${c}</th>`)}`;
const row = (name: string, cells: readonly string[]): Html => html`<tr><th>${name}</th>${cells.map((c) => html`<td class="num">${c}</td>`)}</tr>`;

const KIND_COLUMNS = ["Transactions", "Share of all", "Receipts read", "Average gas", "Gas used", "Network fee (wei)"];

function kindTable(f: Figures): Html {
  const rows = f.kinds.map((k) =>
    row(k.kind, [count(k.n), `${k.share}%`, count(k.receipts), k.gasAverage === null ? "–" : big(k.gasAverage), big(k.gas), big(k.fee)]),
  );
  return html`<h2>By kind of transaction</h2>
    ${grid(headings("Kind", KIND_COLUMNS), rows, KIND_COLUMNS.length + 1, "No transactions.")}`;
}

const TABLE_COLUMNS = ["Hands opened", "Hands settled", "Hands voided", "Rake taken (chips)", "Hand fees charged (chips)", "Players dealt in"];

function tableTable(f: Figures, numbers: TableNumbers): Html {
  const rows = f.tables.map((t) => row(tableCell(numbers, t.table), [count(t.opened), count(t.settled), count(t.voided), chips(t.rake), chips(t.fees), count(t.players)]));
  return html`<h2>By table</h2>
    ${grid(headings("Table", TABLE_COLUMNS), rows, TABLE_COLUMNS.length + 1, "No hands.")}`;
}

const COLUMNS = ["Transactions", "Hands settled", "Rake (chips)", "Hand fees charged (chips)", "Deposits (chips)", "Withdrawals (chips)", "Gas used", "Network fee (wei)", "Players dealt in"];

function dayTable(f: Figures): Html {
  const rows = f.days.slice(-TABLE_DAYS).reverse().map((d) => {
    const cells = [count(d.txs), count(d.settled), chips(d.rake), chips(d.fees), chips(d.deposits), chips(d.withdrawals), big(d.gas), big(d.fee), count(d.players)];
    return row(d.day, cells);
  });
  return html`<h2>Last ${TABLE_DAYS} days</h2>
    ${f.untimed > 0 && html`<p class="muted">${plural(f.untimed, "transaction is", "transactions are")} not timed yet: counted in the totals above and in no day.</p>`}
    ${f.waiting > 0 && html`<p class="note">${plural(f.waiting, "transaction", "transactions")} in all still ${f.waiting === 1 ? "waits for its receipt" : "wait for their receipts"}, so the gas and fee columns may be low.</p>`}
    ${grid(headings("Day (UTC)", COLUMNS), rows, COLUMNS.length + 1, "No days.")}`;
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
        <section>${kindTable(f)}</section>
        <section>${tableTable(f, ctx.tableNumbers)}</section>
        <section>${dayTable(f)}</section>`),
    );
  });
};
