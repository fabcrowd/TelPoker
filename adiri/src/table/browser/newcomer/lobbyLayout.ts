// The layout rules of the pages around the table (the lobby with its steps), as web/e2e/site-layout.spec.ts has them:
// no sideways scroll, every control inside the window, 44 px hit areas on a phone, text of at least 11 px.
import type { Page } from "@playwright/test";
import type { LayoutProblem } from "../layoutGeometry.js";

export const LOBBY_MIN_HIT_PX = 44;
const PHONE_MAX_WIDTH_PX = 480;

export interface LobbyReading {
  scrollWidth: number;
  width: number;
  controls: { name: string; left: number; right: number; hit: { w: number; h: number } | null }[];
  texts: { name: string; px: number }[];
}

// Plain JavaScript run in the page, as a string, so no bundler helper is injected into it.
const measureJs = (phone: boolean): string => `(() => {
  const CONTROLS = 'a[href], button, input, select, [role=tab]';
  const nameOf = (el) => el.tagName.toLowerCase() + ' "' + ((el.textContent || '').trim() || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').slice(0, 60) + '"';
  const isShown = (el) => {
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    for (let e = el; e; e = e.parentElement) {
      const box = e.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1 && getComputedStyle(e).overflow === 'hidden') return false;
    }
    return true;
  };
  const inText = (el) => getComputedStyle(el).display === 'inline' && [...(el.parentElement ? el.parentElement.childNodes : [])].some((n) => n.nodeType === 3 && (n.textContent || '').trim() !== '');
  const hitArea = (el) => {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const reach = (dx, dy) => {
      let d = 0;
      while (document.elementFromPoint(x + dx * d, y + dy * d)?.closest(CONTROLS) === el) d += 0.5;
      return d;
    };
    return { w: reach(-1, 0) + reach(1, 0), h: reach(0, -1) + reach(0, 1) };
  };
  const top = window.scrollY;
  const controls = [...document.querySelectorAll(CONTROLS)].filter(isShown).map((el) => {
    const box = el.getBoundingClientRect();
    return { name: nameOf(el), left: box.left, right: box.right, hit: ${String(phone)} && !inText(el) ? hitArea(el) : null };
  });
  window.scrollTo(0, top);
  const texts = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    const text = (n.textContent || '').trim();
    if (!el || text === '' || el.closest('script, style') || !isShown(el)) continue;
    texts.push({ name: el.tagName.toLowerCase() + ' "' + text.slice(0, 60) + '"', px: parseFloat(getComputedStyle(el).fontSize) });
  }
  return { scrollWidth: document.documentElement.scrollWidth, width: document.documentElement.clientWidth, controls, texts };
})()`;

/** Pure: the problems of one reading of a page. */
export function lobbyProblems(reading: LobbyReading, phone: boolean, moment: string, prefix: string): LayoutProblem[] {
  const none = { x: 0, y: 0, w: 0, h: 0 };
  const problems: LayoutProblem[] = [];
  const report = (rule: string, a: string, detail: string): void => void problems.push({ rule, a: `${prefix}:${a}`, b: "page", rectA: none, rectB: none, moment, detail });
  if (reading.controls.length === 0 || reading.texts.length === 0) report("nothing to measure", "page", "no controls or no texts");
  if (reading.scrollWidth > reading.width + 1) report("the page scrolls sideways", "document", `${reading.scrollWidth} px in ${reading.width} px`);
  for (const c of reading.controls) {
    if (c.left < -1 || c.right > reading.width + 1) report("control outside the window", c.name, `${Math.round(c.left)} to ${Math.round(c.right)} of ${reading.width} px`);
    if (phone && c.hit !== null && Math.min(c.hit.w, c.hit.h) < LOBBY_MIN_HIT_PX - 1) report(`hit area under ${LOBBY_MIN_HIT_PX}x${LOBBY_MIN_HIT_PX}`, c.name, `${c.hit.w}x${c.hit.h}`);
  }
  for (const t of reading.texts) if (t.px < 11) report("text under 11 px", t.name, `${t.px} px`);
  return problems;
}

export async function checkLobbyLayout(page: Page, moment: string, prefix: string): Promise<LayoutProblem[]> {
  const phone = (page.viewportSize()?.width ?? Number.POSITIVE_INFINITY) <= PHONE_MAX_WIDTH_PX;
  await page.evaluate("document.fonts.ready.then(() => null)");
  return lobbyProblems((await page.evaluate(measureJs(phone))) as LobbyReading, phone, moment, prefix);
}
