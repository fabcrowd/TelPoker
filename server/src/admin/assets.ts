// The page's two static files. The colors are the site's Lamplight tokens (web/src/app/globals.css).
export const STYLE = `
* { box-sizing: border-box; }
:root { color-scheme: dark; --ground: #0b0f12; --panel: #12181c; --line: #2a363d; --line-strong: #3a4952; --text: #f2f5f7; --text-2: #b9c5cc; --text-3: #8d9ca6;
  --blue: #4cc2ff; --good: #5bd6a0; --warn: #f2c14e; --bad: #ff7a6b;
  --series-1: #338ced; --series-2: #e76624; --series-3: #00a888; }
body { margin: 0; background: var(--ground); color: var(--text); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: 1280px; margin: 0 auto; padding: 24px; display: grid; gap: 32px; }
main > * { min-width: 0; }
header { display: flex; flex-wrap: wrap; gap: 4px 24px; align-items: baseline; justify-content: space-between; }
h1 { margin: 0; font-size: 24px; }
h2 { margin: 0 0 12px; font-size: 18px; }
p { margin: 0; }
a { color: var(--blue); }
:focus-visible { outline: 3px solid #f6d48a; outline-offset: 2px; }
.muted { color: var(--text-3); font-size: 13px; }
.alerts { margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
.alerts li { padding: 10px 14px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; }
.good { color: var(--good); } .warn { color: var(--warn); } .bad { color: var(--bad); }
.tiles { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.tiles div { padding: 14px 16px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; }
.tiles dt { color: var(--text-2); font-size: 13px; }
.tiles dd { margin: 0; overflow-wrap: anywhere; }
.tiles .value { font-size: 26px; font-weight: 650; line-height: 1.3; }
.scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
table { width: 100%; border-collapse: collapse; font-size: 14px; }
th, td { padding: 9px 12px; text-align: left; vertical-align: top; white-space: nowrap; border-bottom: 1px solid var(--line); }
tbody tr:last-child > * { border-bottom: 0; }
thead th { color: var(--text-3); font-size: 13px; font-weight: 600; }
td { color: var(--text-2); }
.num { text-align: right; font-variant-numeric: tabular-nums; }
.wrap { white-space: normal; min-width: 260px; }
.mono { font-family: ui-monospace, Consolas, monospace; font-size: 13px; }
form { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; align-items: center; }
input, button { min-height: 40px; padding: 0 12px; font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--line-strong); border-radius: 8px; }
input { width: min(320px, 100%); }
button { cursor: pointer; }
.pages { display: flex; gap: 16px; margin-top: 8px; }
form.gift { flex-direction: column; align-items: flex-start; }
form.gift button { background: #e9b44c; border-color: #f6d48a; color: #1a1206; font-weight: 650; }
nav.top, nav.tabs { display: flex; flex-wrap: wrap; gap: 4px; }
nav.top { max-width: 1280px; margin: 0 auto; padding: 16px 24px 0; }
nav.tabs { border-bottom: 1px solid var(--line); }
nav.top a, nav.tabs a { display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px; border-radius: 8px; text-decoration: none; }
nav a[aria-current="page"] { background: var(--panel); color: var(--text); box-shadow: inset 0 -2px var(--blue); }
dl.facts { margin: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; }
dl.facts dt { color: var(--text-3); }
dl.facts dd { margin: 0; overflow-wrap: anywhere; }
form.filters, form.action { align-items: flex-end; }
select, textarea { min-height: 40px; max-width: 100%; padding: 0 12px; font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--line-strong); border-radius: 8px; }
textarea { width: min(480px, 100%); padding: 8px 12px; }
form.filters label, form.action label { display: grid; gap: 2px; color: var(--text-2); font-size: 13px; }
p.note { padding: 10px 14px; background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--blue); border-radius: 8px; }
svg.chart { display: block; width: 100%; overflow: visible; }
svg.chart .bar { fill: var(--series-1); }
svg.chart .line { fill: none; stroke: var(--series-1); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
svg.chart .dot { fill: var(--series-1); stroke: var(--panel); stroke-width: 2; }
svg.chart .bar.s2, svg.chart .dot.s2 { fill: var(--series-2); } svg.chart .line.s2 { stroke: var(--series-2); }
svg.chart .bar.s3, svg.chart .dot.s3 { fill: var(--series-3); } svg.chart .line.s3 { stroke: var(--series-3); }
svg.chart .bar:hover, svg.chart .bar:focus { filter: brightness(1.25); outline: none; }
svg.chart .axis { stroke: var(--line-strong); stroke-width: 1; }
svg.chart .rule { stroke: var(--line); stroke-width: 1; }
svg.chart .label { fill: var(--text-3); font-size: 12px; }
svg.chart .value { fill: var(--text-2); font-size: 12px; }
figure.chart { margin: 0; padding: 14px 16px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; display: grid; gap: 8px; align-content: start; }
figure.chart figcaption { color: var(--text-2); font-size: 13px; }
ul.legend { margin: 0; padding: 0; list-style: none; display: flex; flex-wrap: wrap; gap: 4px 16px; color: var(--text-2); font-size: 13px; }
ul.legend i { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 2px; background: var(--series-1); }
ul.legend i.s2 { background: var(--series-2); } ul.legend i.s3 { background: var(--series-3); }
details.rows summary { min-height: 40px; display: flex; align-items: center; cursor: pointer; color: var(--text-3); font-size: 13px; }
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 12px; }
td.heat { text-align: right; font-variant-numeric: tabular-nums; color: var(--text); }
td.heat.h1 { background: rgba(51, 140, 237, 0.12); } td.heat.h2 { background: rgba(51, 140, 237, 0.26); } td.heat.h3 { background: rgba(51, 140, 237, 0.42); } td.heat.h4 { background: rgba(51, 140, 237, 0.6); }
.who { margin-left: auto; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; min-width: 0; overflow-wrap: anywhere; color: var(--text-2); font-size: 13px; }
.who form { margin: 0; }
.long { overflow-wrap: anywhere; }
.choices { display: flex; flex-wrap: wrap; gap: 8px; }
.choices:empty { display: none; }
main.narrow { max-width: 560px; gap: 16px; }
a.tap { display: inline-flex; align-items: center; min-height: 44px; }
@media (max-width: 700px) { main { padding: 16px; } nav.top { padding: 12px 16px 0; } }
@media (pointer: coarse) {
  nav.top a, nav.tabs a, form a, form button, form input, form select, form textarea { min-height: 44px; }
  form a { display: inline-flex; align-items: center; }
}
`;

/** Swaps the live part every 15 seconds. The search form stays outside it, so typing is never interrupted. */
export const SCRIPT = `
const note = document.getElementById("refresh");
let busy = false;
async function refresh() {
  if (busy || document.hidden) return;
  busy = true;
  try {
    const res = await fetch(location.href, { cache: "no-store", signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("status " + res.status);
    const next = new DOMParser().parseFromString(await res.text(), "text/html");
    for (const part of document.querySelectorAll("[data-live]")) {
      const fresh = next.getElementById(part.id);
      if (fresh) part.replaceChildren(...fresh.childNodes);
    }
    note.textContent = "";
  } catch {
    note.textContent = "Refresh failed. The figures below are old. Reload the page.";
  } finally {
    busy = false;
  }
}
// A page without live parts (a list, a profile, a form) is never fetched again.
if (note && document.querySelector("[data-live]")) {
  setInterval(refresh, 15000);
  document.addEventListener("visibilitychange", refresh);
}
`;
