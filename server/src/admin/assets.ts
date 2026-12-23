// The page's two static files. The colors are the site's Lamplight tokens (web/src/app/globals.css).
export const STYLE = `
* { box-sizing: border-box; }
:root { color-scheme: dark; --ground: #0b0f12; --panel: #12181c; --line: #2a363d; --line-strong: #3a4952; --text: #f2f5f7; --text-2: #b9c5cc; --text-3: #8d9ca6;
  --blue: #4cc2ff; --good: #5bd6a0; --warn: #f2c14e; --bad: #ff7a6b; }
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
@media (max-width: 700px) { main { padding: 16px; } }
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
setInterval(refresh, 15000);
document.addEventListener("visibilitychange", refresh);
`;
