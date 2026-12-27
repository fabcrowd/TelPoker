// What every page of the dashboard shares: the page around its content, the navigation, and how a number, a time, an
// amount, a tile and a table are shown.
import { ADIRI_DISPLAY_UNIT, formatTel, formatUnitAmount } from "@telcoinpoker/shared";
import { html, render, type Html } from "./html";

export interface NavEntry {
  id: string;
  href: string;
  label: string;
}

/** The pages in the navigation, in its order. */
export const NAV: readonly NavEntry[] = [
  { id: "overview", href: "/admin", label: "Overview" },
  { id: "events", href: "/admin/events", label: "Games" },
  { id: "players", href: "/admin/players", label: "Players" },
  { id: "ecosystem", href: "/admin/ecosystem", label: "Ecosystem" },
  { id: "chain", href: "/admin/chain", label: "Chain" },
  { id: "chat", href: "/admin/chat", label: "Chat" },
  { id: "log", href: "/admin/actions", label: "Log" },
];

/** Where app.ts puts what depends on the request. Escaped text cannot form it. */
export const NAV_MORE = "<!--more-->";

/** What the navigation gets when there is a pass contract: the Admins page, after the others, and who is signed in. */
export function navMore({ onAdmins, who, wallet }: { onAdmins: boolean; who: string; wallet: boolean }): string {
  const admins = onAdmins ? html`<a href="/admin/admins" aria-current="page">Admins</a>` : link("/admin/admins", "Admins");
  const signOut = wallet && html`<form method="post" action="/admin/logout"><button>Sign out</button></form>`;
  return render(html`${admins}<div class="who"><span>Signed in as <span class="mono">${who}</span></span>${signOut}</div>`);
}

const TEL_DIGITS = 4;

export const tel = (wei: string): string => `${formatTel(BigInt(wei), TEL_DIGITS)} TEL`;
export const chips = (wei: string): string => formatUnitAmount(BigInt(wei), ADIRI_DISPLAY_UNIT);
export const count = (n: number): string => n.toLocaleString("en-US");
export const when = (at: Date | null): string => {
  if (at === null) return "never";
  // toISOString throws on an invalid date, and one value must not take a page down.
  return Number.isNaN(at.getTime()) ? "unknown" : at.toISOString().slice(0, 16).replace("T", " ");
};
export const amount = (wei: bigint | undefined): string => (wei === undefined ? "–" : chips(wei.toString()));

export const link = (href: string, text: string): Html => html`<a href="${href}">${text}</a>`;

export const tile = (label: string, value: string, note: string): Html =>
  html`<div><dt>${label}</dt><dd class="value">${value}</dd><dd class="muted">${note}</dd></div>`;

export const grid = (head: Html, rows: readonly Html[], columns: number, empty: string): Html =>
  html`<div class="scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows.length > 0 ? rows : html`<tr><td colspan="${columns}">${empty}</td></tr>`}</tbody></table></div>`;

export interface Shell {
  title: string;
  /** The id of the entry in `nav` that this page belongs to. */
  active: string;
  nav: readonly NavEntry[];
  body: Html;
}

export function shell({ title, active, nav, body }: Shell): string {
  const entry = ({ id, href, label }: NavEntry): Html => (id === active ? html`<a href="${href}" aria-current="page">${label}</a>` : link(href, label));
  const page = render(html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/admin/style.css"><script src="/admin/app.js" defer></script></head>
<body><nav class="top" aria-label="Pages">${nav.map(entry)}</nav><main>${body}</main></body></html>`);
  // The first "</nav>" is the navigation's own end.
  return page.replace("</nav>", () => `${NAV_MORE}</nav>`);
}
