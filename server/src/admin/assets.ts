// The page's two static files. The colors are the site's Lamplight tokens (web/src/app/globals.css).
import { EVENTS_SCRIPT } from "./events/script";
import { html } from "./html";

// The two paths of the brand mark, the same drawing as web/src/app/BrandMark.tsx: the body, then the lid and the stem.
const MARK_SHADE = "M12.26 20.94C9.71 23.81 8 27.18 8 31.5C8 39 12 47 19.5 47C23.9 47 29.4 43.5 32 37.5C34.6 43.5 40.1 47 44.5 47C52 47 56 39 56 31.5C56 27.18 54.29 23.81 51.74 20.94L32 32Z";
const MARK_LIGHT = "M32 4C28.28 9.89 19.96 13.66 14.16 19.01L32 29L49.84 19.01C44.04 13.66 35.72 9.89 32 4ZM30.7 45.6L33.3 45.6L44 60L20 60Z";

// The wordmark as outlines, from docs/design/brand/lockup-horizontal-one-color-light.svg: this process serves no font.
const WORDMARK = "M90.55 41.83V18.93H79.43V14.15H107.17V18.93H96.02V41.83ZM121.59 42.31Q117.79 42.31 115.12 41.12Q112.44 39.93 111.02 37.47Q109.61 35.01 109.61 31.23Q109.61 27.48 111 25.01Q112.39 22.55 115.06 21.33Q117.72 20.11 121.49 20.11Q125.27 20.11 127.83 21.32Q130.39 22.53 131.67 24.88Q132.95 27.23 132.95 30.68V32.47H114.83Q114.93 34.56 115.75 35.87Q116.58 37.19 118.09 37.79Q119.61 38.39 121.72 38.39Q122.74 38.39 123.79 38.14Q124.84 37.89 125.72 37.41Q126.6 36.93 127.17 36.2Q127.74 35.47 127.82 34.5H132.84Q132.83 36.2 132.07 37.64Q131.32 39.08 129.86 40.12Q128.41 41.16 126.32 41.74Q124.23 42.31 121.59 42.31ZM114.86 29.02H127.69Q127.69 27.68 127.21 26.74Q126.73 25.8 125.88 25.2Q125.03 24.6 123.91 24.33Q122.8 24.05 121.51 24.05Q119.59 24.05 118.14 24.6Q116.7 25.14 115.88 26.25Q115.06 27.36 114.86 29.02ZM137.18 41.83V12.66H142.19V41.83ZM158.15 42.31Q154.36 42.31 151.74 41.1Q149.11 39.88 147.76 37.4Q146.41 34.93 146.41 31.2Q146.41 27.46 147.77 25.01Q149.12 22.55 151.75 21.33Q154.38 20.11 158.16 20.11Q160.53 20.11 162.51 20.65Q164.5 21.19 165.96 22.28Q167.43 23.38 168.22 24.98Q169.01 26.58 169.01 28.71H163.95Q163.95 27.16 163.19 26.14Q162.43 25.12 161.12 24.6Q159.81 24.08 158.13 24.08Q156.06 24.08 154.6 24.83Q153.13 25.58 152.36 27.07Q151.59 28.56 151.59 30.84V31.57Q151.59 33.81 152.37 35.32Q153.15 36.83 154.65 37.59Q156.15 38.35 158.31 38.35Q159.95 38.35 161.27 37.8Q162.58 37.26 163.37 36.21Q164.15 35.16 164.15 33.7H169.01Q169.01 35.8 168.21 37.41Q167.4 39.03 165.95 40.11Q164.5 41.2 162.51 41.76Q160.52 42.31 158.15 42.31ZM184.25 42.31Q180.44 42.31 177.76 41.08Q175.09 39.85 173.7 37.38Q172.31 34.91 172.31 31.2Q172.31 27.45 173.7 25Q175.09 22.55 177.76 21.33Q180.44 20.11 184.25 20.11Q188.08 20.11 190.75 21.33Q193.42 22.55 194.81 25Q196.2 27.45 196.2 31.2Q196.2 34.91 194.81 37.38Q193.42 39.85 190.75 41.08Q188.08 42.31 184.25 42.31ZM184.25 38.33Q186.43 38.33 187.94 37.58Q189.45 36.82 190.23 35.31Q191.01 33.81 191.01 31.57V30.83Q191.01 28.57 190.23 27.08Q189.45 25.58 187.94 24.84Q186.43 24.09 184.25 24.09Q182.08 24.09 180.57 24.84Q179.06 25.58 178.28 27.08Q177.5 28.57 177.5 30.83V31.57Q177.5 33.81 178.28 35.31Q179.06 36.82 180.57 37.58Q182.08 38.33 184.25 38.33ZM200.44 17.06V12.66H205.45V17.06ZM200.44 41.83V20.6H205.45V41.83ZM210.6 41.83V20.6H214.68L215.06 23.98H215.39Q216.41 22.59 217.73 21.74Q219.06 20.9 220.58 20.51Q222.11 20.11 223.66 20.11Q226.28 20.11 228.11 20.95Q229.93 21.79 230.89 23.57Q231.85 25.34 231.85 28.18V41.83H226.83V29.06Q226.83 27.71 226.48 26.81Q226.13 25.91 225.47 25.37Q224.82 24.84 223.9 24.62Q222.98 24.39 221.87 24.39Q220.22 24.39 218.8 25.11Q217.37 25.83 216.49 27.1Q215.61 28.38 215.61 30.1V41.83ZM237.21 41.83V14.11H256.58Q259.33 14.11 261.36 15.3Q263.4 16.49 264.52 18.59Q265.65 20.7 265.65 23.48Q265.65 26.3 264.5 28.43Q263.35 30.57 261.3 31.75Q259.24 32.92 256.5 32.92H245.41V41.83ZM245.41 26.86H254.27Q255.99 26.86 256.88 25.99Q257.76 25.13 257.76 23.52Q257.76 22.43 257.37 21.7Q256.97 20.97 256.2 20.58Q255.43 20.2 254.27 20.2H245.41ZM280.77 42.31Q276.75 42.31 273.79 41.08Q270.82 39.86 269.2 37.39Q267.57 34.92 267.57 31.19Q267.57 27.44 269.2 24.97Q270.82 22.51 273.79 21.29Q276.75 20.08 280.77 20.08Q284.8 20.08 287.76 21.29Q290.73 22.51 292.36 24.97Q293.98 27.44 293.98 31.19Q293.98 34.92 292.36 37.39Q290.73 39.86 287.76 41.08Q284.8 42.31 280.77 42.31ZM280.77 37.22Q282.68 37.22 283.92 36.55Q285.16 35.87 285.76 34.64Q286.35 33.41 286.35 31.75V30.64Q286.35 28.97 285.76 27.74Q285.16 26.51 283.92 25.84Q282.68 25.17 280.77 25.17Q278.86 25.17 277.63 25.84Q276.39 26.51 275.8 27.74Q275.2 28.97 275.2 30.64V31.75Q275.2 33.41 275.8 34.64Q276.39 35.87 277.63 36.55Q278.86 37.22 280.77 37.22ZM297.63 41.83V12.61H305.08V29.06L313.68 20.56H322.67L314.22 29.05L322.93 41.83H314.26L308.78 33.47L305.08 36.37V41.83ZM337.83 42.31Q333.7 42.31 330.67 41.13Q327.64 39.95 325.99 37.48Q324.34 35.02 324.34 31.2Q324.34 27.45 325.97 24.98Q327.59 22.51 330.55 21.29Q333.51 20.08 337.51 20.08Q341.64 20.08 344.56 21.26Q347.48 22.45 349.02 24.87Q350.56 27.3 350.56 31.04V32.62H332.03Q332.11 34.27 332.77 35.38Q333.44 36.48 334.72 37.01Q336.01 37.55 337.87 37.55Q338.94 37.55 339.86 37.31Q340.78 37.08 341.47 36.65Q342.16 36.22 342.55 35.62Q342.94 35.03 342.97 34.29H350.5Q350.5 36.18 349.58 37.68Q348.66 39.17 346.98 40.21Q345.29 41.24 342.96 41.77Q340.64 42.31 337.83 42.31ZM332.07 28.76H342.72Q342.72 27.84 342.37 27.12Q342.02 26.4 341.36 25.89Q340.7 25.38 339.79 25.12Q338.87 24.85 337.77 24.85Q336.05 24.85 334.85 25.33Q333.64 25.8 332.95 26.68Q332.26 27.56 332.07 28.76ZM354.24 41.83V20.56H360.31L360.82 24.02H361.15Q361.73 22.78 362.64 21.88Q363.54 20.99 364.72 20.52Q365.9 20.05 367.23 20.05Q368.03 20.05 368.72 20.18Q369.4 20.3 369.93 20.52V26.52H366.81Q365.47 26.52 364.5 26.93Q363.53 27.34 362.91 28.07Q362.29 28.81 361.99 29.79Q361.69 30.78 361.69 31.96V41.83Z";

/** The horizontal lockup of the page headers: the mark and the name, drawn as in the brand file: the mark in brass, the name in the color of the text. */
export const LOCKUP = html`<svg class="lockup" viewBox="0 0 373.93 56" width="160" height="24" role="img" aria-label="TelcoinPoker" fill="currentColor"><g transform="translate(-4 -4)"><path fill="#e9b44c" d="${MARK_SHADE}"/><path fill="#f6d48a" d="${MARK_LIGHT}"/></g><path d="${WORDMARK}"/></svg>`;

export const STYLE = `
* { box-sizing: border-box; }
:root { color-scheme: dark; --ground: #18100c; --well: #08262c; --panel: #0d3239; --line: #1f5a62; --felt-line: #5f9ea4; --text: #f3ead7; --text-2: #d6cbb4; --text-3: #bcb39f;
  --good: #5bd6a0; --warn: #f2c14e; --bad: #ff7a6b;
  --brass: #e9b44c; --brass-light: #f6d48a;
  --series-1: #338ced; --series-2: #e76624; --series-3: #00a888; }
body { margin: 0; background: var(--ground); color: var(--text); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: 1280px; margin: 0 auto; padding: 24px; display: grid; gap: 32px; }
main > * { min-width: 0; }
header { display: flex; flex-wrap: wrap; gap: 4px 24px; align-items: baseline; justify-content: space-between; }
h1 { margin: 0; font-size: 24px; }
.lockup { margin-right: 8px; vertical-align: -0.2em; }
h2 { margin: 0 0 12px; font-size: 18px; }
p { margin: 0; }
a { color: var(--text); text-decoration: underline; text-decoration-color: var(--felt-line); text-underline-offset: 3px; }
a:hover { text-decoration-color: var(--text); }
:focus-visible { outline: 3px solid var(--brass-light); outline-offset: 2px; }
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
input, button { min-height: 40px; padding: 0 12px; font: inherit; color: var(--text); background: var(--well); border: 1px solid var(--felt-line); border-radius: 8px; }
input { width: min(320px, 100%); }
button { cursor: pointer; background: transparent; }
.pages { display: flex; gap: 16px; margin-top: 8px; }
form.gift { flex-direction: column; align-items: flex-start; }
form.gift button { background: var(--brass); border-color: var(--brass-light); color: #1a1206; font-weight: 650; }
nav.top, nav.tabs { display: flex; flex-wrap: wrap; gap: 4px; }
nav.top { max-width: 1280px; margin: 0 auto; padding: 16px 24px 0; }
nav.tabs { border-bottom: 1px solid var(--line); }
nav.top a, nav.tabs a { display: inline-flex; align-items: center; min-height: 40px; padding: 0 14px; border-radius: 8px; text-decoration: none; color: var(--text-2); }
nav.tabs a { border: 1px solid var(--felt-line); margin-bottom: 8px; }
nav a[aria-current="page"] { background: var(--panel); color: var(--text); box-shadow: inset 0 -2px var(--brass); }
dl.facts { margin: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; }
dl.facts dt { color: var(--text-3); }
dl.facts dd { margin: 0; overflow-wrap: anywhere; }
form.filters, form.action { align-items: flex-end; }
select, textarea { min-height: 40px; max-width: 100%; padding: 0 12px; font: inherit; color: var(--text); background: var(--well); border: 1px solid var(--felt-line); border-radius: 8px; }
textarea { width: min(480px, 100%); padding: 8px 12px; }
form.filters label, form.action label { display: grid; gap: 2px; color: var(--text-2); font-size: 13px; }
p.note { padding: 10px 14px; background: var(--panel); border: 1px solid var(--line); border-left: 3px solid var(--felt-line); border-radius: 8px; }
svg.chart { display: block; width: 100%; overflow: visible; }
svg.chart .bar { fill: var(--series-1); }
svg.chart .line { fill: none; stroke: var(--series-1); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
svg.chart .dot { fill: var(--series-1); stroke: var(--panel); stroke-width: 2; }
svg.chart .bar.s2, svg.chart .dot.s2 { fill: var(--series-2); } svg.chart .line.s2 { stroke: var(--series-2); }
svg.chart .bar.s3, svg.chart .dot.s3 { fill: var(--series-3); } svg.chart .line.s3 { stroke: var(--series-3); }
svg.chart .bar:hover, svg.chart .bar:focus { filter: brightness(1.25); outline: none; }
svg.chart .axis { stroke: var(--felt-line); stroke-width: 1; }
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
form.game { flex-direction: column; align-items: flex-start; margin: 12px 0 0; }
form.game label { display: grid; gap: 2px; color: var(--text-2); font-size: 13px; max-width: 100%; }
form.game .row { display: flex; flex-wrap: wrap; gap: 8px; }
form.game p.bad, form.game p.note { max-width: 640px; }
button.main { background: var(--brass); border-color: var(--brass-light); color: #1a1206; font-weight: 650; }
[aria-invalid="true"] { border-color: var(--bad); }
nav.tabs a[aria-current="true"] { background: var(--panel); color: var(--text); box-shadow: inset 0 -2px var(--brass); }
.games { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); gap: 12px; align-items: start; }
article.game { min-width: 0; padding: 14px 16px; background: var(--panel); border: 1px solid var(--line); border-radius: 8px; overflow-wrap: anywhere; }
article.game h3 { margin: 0; font-size: 16px; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; align-items: flex-start; }
.actions details[open] { flex-basis: 100%; }
article.game summary { min-height: 44px; display: inline-flex; align-items: center; padding: 0 16px; border: 1px solid var(--felt-line); border-radius: 8px; cursor: pointer; list-style: none; }
article.game summary::-webkit-details-marker { display: none; }
article.game details[open] summary { background: var(--well); }
ul.places { margin: 8px 0 0; padding: 0; list-style: none; color: var(--text-2); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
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
${EVENTS_SCRIPT}`;
