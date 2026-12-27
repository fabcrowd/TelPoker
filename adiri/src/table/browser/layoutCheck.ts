import type { Page } from "@playwright/test";
import { dedupeProblems, isCounted, layoutProblemsOf, type LayoutItem, type LayoutProblem, type Rect } from "./layoutGeometry.js";

// The page-side half of the layout check: it measures the elements the rules name and hands the numbers to layoutGeometry.ts.
// It reads the page only. Selectors are test ids; the ids the page does not carry yet are listed in PAGE_IDS_NEEDED.

/**
 * Test ids the page must carry for every rule to see its elements. An element without its id is skipped (the rule
 * cannot fire), so a missing id never fails a run by itself.
 */
export const PAGE_IDS_NEEDED: readonly { id: string; element: string }[] = [
  { id: "stage", element: "the .tp-stage div in Stage.tsx (the transformed stage that holds the felt, seats, cards and pot); until it exists the check falls back to the .tp-stage class" },
];

export interface RawItem extends LayoutItem {
  hidden: boolean;
  opacity: number;
  /** A transform animation is running on the element at this instant (a card mid-flip): its rect is in flux. */
  animating: boolean;
}

/** How long to wait before an element that was animating is read again. */
export const ANIMATION_RECHECK_MS = 400;

export interface PageReading {
  viewport: Rect;
  stage: Rect | null;
  items: RawItem[];
  /** What the phone rules look at; null on a window wider than any phone, or without the stage. */
  phone?: PhoneReading | null;
}

/** The phone rules run on a window up to this wide, and on a phone on its side: up to this low and narrower than the page's desktop layout. */
export const PHONE_MAX_WIDTH_PX = 480;
export const FLAT_MAX_HEIGHT_PX = 500;
export const FLAT_MAX_WIDTH_PX = 999;

/** Pure: whether the phone rules judge a window of this size. */
export const isPhoneWindow = (width: number, height: number): boolean => width <= PHONE_MAX_WIDTH_PX || (width <= FLAT_MAX_WIDTH_PX && height <= FLAT_MAX_HEIGHT_PX);
/** The smallest hit area of a button on a phone, and the rounding it may miss it by. */
export const MIN_HIT_PX = 44;
const HIT_TOLERANCE_PX = 0.5;
/** The smallest text inside the table area on a phone, as drawn (after the stage's scale). */
export const MIN_TEXT_PX = 11;
const TEXT_TOLERANCE_PX = 0.05;
const OVERFLOW_TOLERANCE_PX = 1;
const ON_SCREEN_TOLERANCE_PX = 1;
const STAGE_TOLERANCE_PX = 2;

export interface PhoneControl {
  id: string;
  /** The drawn box, and the box that takes a tap: the drawn one plus its ::after area. */
  rect: Rect;
  hit: Rect;
  /** It belongs to the action area. */
  inBand: boolean;
  hidden: boolean;
  opacity: number;
  animating: boolean;
}

export interface PhoneReading {
  scrollWidth: number;
  clientWidth: number;
  controls: PhoneControl[];
  /** Visible text inside the table area with its drawn font size. */
  texts: { id: string; px: number; animating: boolean }[];
  /** The action area and whatever of it sticks out above it. */
  band: { id: string; rect: Rect }[];
  /** The table page's own boxes. The shell clips what sticks out of it, so a stretched column never makes the page scroll. */
  containers: { id: string; rect: Rect }[];
  /** The drawer covers the table as a sheet: nobody sees the layout under it, so only the sheet's parts and the vote notice are judged. */
  sheetOpen?: boolean;
}

/** The top bar's elements measured by their own box. The key chip, the lobby balance and the hand number are collected apart. */
export const TOP_CONTROL_IDS = ["back-link", "table-meta-head", "header-account", "header-sign-in", "mute-toggle", "how-it-works", "testnet-banner", "connection-state", "toggle-drawer", "open-chat", "open-settings", "leave-table"] as const;
/** The head of the side drawer; a closed drawer has no size, so these count only while it is open. */
export const DRAWER_CONTROL_IDS = ["drawer-tab-cashier", "drawer-tab-receipt", "drawer-tab-votes", "drawer-tab-settings", "drawer-tab-help", "drawer-chat", "drawer-menu", "drawer-close"] as const;
/** What stands over or beside an open sheet, and so is judged while the table under it is not. */
const OVER_SHEET_GROUPS = ["drawer-control", "drawer-strip", "vote-notice"];

// Plain JavaScript run in the page, as a string like the snapshot, so no bundler helper is injected into it.
const COLLECT_JS = `(() => {
  const q = (id) => document.querySelector('[data-testid="' + id + '"]');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rectOf = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const opacityOf = (e) => { let o = 1; for (let n = e; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
  const moves = (a) => {
    if (a.playState !== 'running' || !a.effect || !a.effect.getKeyframes) return false;
    return a.effect.getKeyframes().some((k) => ['transform', 'rotate', 'scale', 'translate'].some((p) => p in k));
  };
  const movingOf = (e) => { for (let n = e; n && n.nodeType === 1; n = n.parentElement) { if (n.getAnimations && n.getAnimations().some(moves)) return true; } return false; };
  const items = [];
  const add =(e, id, groups, extra) => {
    if (!e) return;
    items.push(Object.assign({ id, groups, rect: rectOf(e), hidden: getComputedStyle(e).visibility === 'hidden', opacity: opacityOf(e), animating: movingOf(e) }, extra || {}));
  };
  const withScroll = (e) => ({ scroll: { scrollWidth: e.scrollWidth, clientWidth: e.clientWidth } });
  const stageEl = q('stage') || document.querySelector('.tp-stage');
  let heroSeat;
  for (let n = 0; n < 9; n++) { const s = q('seat-' + n); if (s && s.getAttribute('data-mine') === 'true') heroSeat = n; }

  const chip = q('key-chip');
  if (chip) add(chip, 'key-chip', ['key-chip', 'top-control'], withScroll(chip));
  const lobby = q('topbar-lobby-balance');
  if (lobby) add(lobby, 'topbar-lobby-balance', ['lobby', 'top-control'], withScroll(lobby));
  for (const id of ${JSON.stringify(TOP_CONTROL_IDS)}) { const e = q(id); if (e) add(e, id, ['top-control']); }
  // The table name has no test id: it is the bar's one element that reads "Table <number>".
  const bar = q('top-bar');
  const tableName = bar ? [...bar.querySelectorAll('h1, div')].find((d) => d.children.length === 0 && /^Table [0-9]+$/.test(d.textContent || '')) : null;
  if (tableName) add(tableName, 'table-name', ['top-control']);
  // The hand number itself is for screen readers (1 px); the line that shows it, cut with an ellipsis by design, is what takes room.
  const handNo = q('hand-number');
  if (handNo) add(handNo.closest('[data-testid="table-meta-tail"]'), 'hand-number', ['top-control']);
  for (const id of ${JSON.stringify(DRAWER_CONTROL_IDS)}) {
    const e = q(id);
    if (!e) continue;
    // The tabs scroll where they do not all fit: only what of a tab is inside its row can lie on anything.
    const row = e.closest('[role="tablist"]');
    if (!row) { add(e, id, ['drawer-control']); continue; }
    const r = rectOf(e);
    const b = rectOf(row);
    const x = Math.max(r.x, b.x);
    add(e, id, ['drawer-control'], { rect: { x, y: r.y, w: Math.max(0, Math.min(r.x + r.w, b.x + b.w) - x), h: r.h } });
  }

  for (let n = 0; n < 9; n++) {
    const plate = q('seat-' + n + '-plate');
    if (plate) {
      add(plate, 'seat-' + n + '-plate', ['seat-plate'], Object.assign({ seat: n }, withScroll(plate)));
      const take = plate.querySelector('[data-testid="take-seat-button"]');
      if (take) add(take, 'seat-' + n + '-take-seat', ['seat-plate'], Object.assign({ seat: n }, withScroll(take)));
      for (const cls of ['name', 'stack']) { const t = plate.querySelector('.' + cls); if (t) add(t, 'seat-' + n + '-' + cls, ['plate-text'], Object.assign({ seat: n }, withScroll(t))); }
    }
    // Every tag hangs at its seat. Only the last action has a test id; Fold, All in, Won and Leaving are named by their kind.
    const seatEl = q('seat-' + n);
    for (const t of seatEl ? seatEl.querySelectorAll('.tp-act') : []) {
      const kind = ['fold', 'allin', 'win'].find((k) => t.classList.contains(k)) || 'leaving';
      add(t, t.getAttribute('data-testid') || 'seat-' + n + '-tag-' + kind, ['tag'], { seat: n });
    }
    const bet = q('seat-' + n + '-bet');
    if (bet) add(bet, 'seat-' + n + '-bet', ['bet'], { seat: n });
  }

  const cardEls = [...document.querySelectorAll('.tp-card:not(.slot)')].filter((c) => stageEl && stageEl.contains(c) && !c.closest('[data-testid="deck"]'));
  const counters = {};
  for (const c of cardEls) {
    const board = c.closest('[data-testid="board"]');
    const own = c.closest('[data-testid="own-hole"]');
    const seatBox = c.closest('[data-testid^="seat-"]');
    const seatMatch = seatBox ? /^seat-([0-9]+)/.exec(seatBox.getAttribute('data-testid') || '') : null;
    let owner = 'card';
    let groups = ['card'];
    let seat;
    if (board) { owner = 'board-card'; groups = ['card', 'board-card']; }
    else if (own) { owner = 'own-hole-card'; groups = ['card', 'seat-card']; seat = heroSeat; }
    else if (seatMatch) { seat = Number(seatMatch[1]); owner = 'seat-' + seat + '-card'; groups = ['card', 'seat-card']; }
    const i = counters[owner] || 0;
    counters[owner] = i + 1;
    add(c, owner + '-' + i, groups, { seat, offset: { w: c.offsetWidth, h: c.offsetHeight } });
  }

  const one = (id, groups, name) => { const e = q(id); if (e) add(e, name || id, groups); };
  one('drawer-strip', ['drawer-strip']);
  one('vote-bar', ['vote-notice']);
  one('pot', ['pot']);
  // The chip pile hangs left of the pot total and has no test id of its own.
  const potEl = q('pot');
  const pile = potEl && potEl.parentElement ? potEl.parentElement.querySelector('.tp-chipstack') : null;
  if (pile) add(pile, 'pot-pile', ['pot']);
  // Neither the pot's caption nor the dealer chip has a test id.
  const potLabel = potEl && potEl.closest('.tp-pot') ? potEl.closest('.tp-pot').querySelector('.label') : null;
  if (potLabel) add(potLabel, 'pot-label', ['pot-label']);
  const dealerChip = stageEl ? stageEl.querySelector('.tp-dealer') : null;
  if (dealerChip) add(dealerChip, 'dealer-chip', ['dealer']);
  one('pot-split', ['pot']);
  one('pot-chips', ['pot']);
  one('deck', ['deck']);
  one('result-line', ['result']);
  one('receipt-chip', ['result']);
  one('compact-log', ['compact-log']);
  one('chat-dock', ['compact-log']);
  for (let n = 0; n < 9; n++) { const e = q('seat-' + n + '-speech'); if (e) add(e, 'seat-' + n + '-speech', ['speech'], { seat: n }); }
  one('action-log', ['hand-log']);
  one('action-bar', ['action-bar']);
  one('turn-indicator', ['turn-line']);
  one('action-band', ['band']);
  for (const e of document.querySelectorAll('[data-testid="action-bar"] button, [data-testid="action-bar"] input')) add(e, e.getAttribute('data-testid') || (e.tagName + '-' + items.length), ['action-button']);

  const phoneReading = () => {
    // How much the element is scaled as drawn: every transform and scale from it up to the page.
    const scaleOf = (e) => {
      let s = 1;
      for (let n = e; n && n.nodeType === 1; n = n.parentElement) {
        const st = getComputedStyle(n);
        if (st.transform && st.transform !== 'none') { const m = new DOMMatrixReadOnly(st.transform); s *= Math.hypot(m.a, m.b); }
        if (st.scale && st.scale !== 'none') s *= parseFloat(st.scale);
      }
      return s;
    };
    const idOf = (e) => {
      const own = e.getAttribute('data-testid');
      if (own) return own;
      const near = e.closest('[data-testid]');
      return (near ? near.getAttribute('data-testid') : 'page') + '.' + (e.getAttribute('aria-label') || e.classList[0] || e.tagName.toLowerCase());
    };
    const state = (e) => ({ hidden: getComputedStyle(e).visibility === 'hidden', opacity: opacityOf(e), animating: movingOf(e) });
    // The drawn box joined with a positioned ::after box, which the page uses to give a small button a larger tap area.
    const hitOf = (e) => {
      const r = rectOf(e);
      const a = getComputedStyle(e, '::after');
      if (a.content === 'none' || a.content === 'normal' || a.position !== 'absolute' || a.pointerEvents === 'none') return r;
      // A static button's ::after hangs from the nearest positioned ancestor (the empty seat's whole tile is its button).
      const base = getComputedStyle(e).position === 'static' ? e.offsetParent : e;
      if (!base || getComputedStyle(base).position === 'static') return r;
      const b = rectOf(base);
      const w = parseFloat(a.width);
      const h = parseFloat(a.height);
      let x = base.clientLeft + parseFloat(a.left);
      let y = base.clientTop + parseFloat(a.top);
      if (![w, h, x, y].every(Number.isFinite)) return r;
      const shift = (v, size) => (v === undefined ? 0 : v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v) || 0);
      const t = a.translate && a.translate !== 'none' ? a.translate.split(' ') : [];
      x += shift(t[0], w);
      y += shift(t[1], h);
      if (a.transform && a.transform !== 'none') { const m = new DOMMatrixReadOnly(a.transform); x += m.e; y += m.f; }
      const s = scaleOf(e);
      const left = Math.min(r.x, b.x + x * s);
      const top = Math.min(r.y, b.y + y * s);
      return { x: left, y: top, w: Math.max(r.x + r.w, b.x + (x + w) * s) - left, h: Math.max(r.y + r.h, b.y + (y + h) * s) - top };
    };
    const bandEl = q('action-band');
    const controls = [...document.querySelectorAll('button, [role="button"], a.tp-btn, a.tp-iconbtn, .tp-slider')]
      .map((e) => Object.assign({ id: idOf(e), rect: rectOf(e), hit: hitOf(e), inBand: !!bandEl && bandEl.contains(e) }, state(e)));
    const texts = [];
    const area = q('table-view') || stageEl;
    const walker = document.createTreeWalker(area, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const e = n.parentElement;
      if (!e || !(n.textContent || '').trim() || e.closest('svg, style, script')) continue;
      const r = rectOf(e);
      const st = state(e);
      // A box of 1 px is text for screen readers only.
      if (r.w <= 1 || r.h <= 1 || st.hidden || st.opacity <= 0.05 || r.x >= vw || r.y >= vh || r.x + r.w <= 0 || r.y + r.h <= 0) continue;
      texts.push({ id: idOf(e), px: parseFloat(getComputedStyle(e).fontSize) * scaleOf(e), animating: st.animating });
    }
    const band = [];
    if (bandEl) {
      const b = rectOf(bandEl);
      const out = [];
      band.push({ id: 'action-band', rect: b });
      for (const e of bandEl.querySelectorAll('*')) {
        const r = rectOf(e);
        if (r.w <= 1 || r.h <= 1 || r.y >= b.y || out.some((o) => o.contains(e)) || getComputedStyle(e).visibility === 'hidden' || opacityOf(e) <= 0.05) continue;
        out.push(e);
        band.push({ id: idOf(e), rect: r });
      }
    }
    // "table-view" is the main column's box: "table-main" itself stays as wide as the screen while its column grows.
    const containers = ['table-main', 'chat-ticker', 'table-view', 'stage', 'action-band'].map((id) => ({ id, e: q(id) })).filter((c) => c.e).map((c) => ({ id: c.id, rect: rectOf(c.e) }));
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, containers, controls, texts, band, sheetOpen: q('table-drawer')?.getAttribute('data-open') === 'true' };
  };

  return { viewport: { x: 0, y: 0, w: vw, h: vh }, stage: stageEl ? rectOf(stageEl) : null, items, phone: stageEl && vw <= ${FLAT_MAX_WIDTH_PX} ? phoneReading() : null };
})()`;

/** Pure: the items the rules look at: those with a size, not hidden, not near transparent, and touching the viewport. */
export function countedItems(reading: PageReading): LayoutItem[] {
  return reading.items
    .filter((i) => !i.animating && isCounted(i.rect, i.hidden, i.opacity, reading.viewport))
    .map(({ hidden: _hidden, opacity: _opacity, animating: _animating, ...item }) => item);
}

/** Pure: how many counted-by-size elements are skipped because a transform animation is running on them. */
export const animatingCount = (reading: PageReading): number => reading.items.filter((i) => i.animating).length;

/** Pure: how many controls and texts the phone rules skip for the same reason. */
export const phoneCount = (reading: PageReading): number => (reading.phone == null ? 0 : [...reading.phone.controls, ...reading.phone.texts].filter((i) => i.animating).length);

const shown = (px: number): string => px.toFixed(1);

/** Pure: how far a box sticks out of the screen's left or right edge; 0 or less when it does not. */
export const sidewaysOut = (rect: Rect, viewport: Rect): number => Math.max(viewport.x - rect.x, rect.x + rect.w - viewport.x - viewport.w);

/** Pure: the rules of a phone page: no sideways scroll, hit areas, text size, the action controls on screen, the action area clear of the stage. */
function phoneProblemsOf(reading: PageReading, moment: string): LayoutProblem[] {
  const { phone, viewport, stage } = reading;
  if (phone == null || !isPhoneWindow(viewport.w, viewport.h)) return [];
  const problems: LayoutProblem[] = [];
  const report = (rule: string, a: string, rectA: Rect, b: string, rectB: Rect, detail: string): void => void problems.push({ rule: `phone: ${rule}`, a, b, rectA, rectB, moment, detail });
  if (phone.scrollWidth > phone.clientWidth + OVERFLOW_TOLERANCE_PX) {
    report("the page scrolls sideways", "document", { x: 0, y: 0, w: phone.scrollWidth, h: viewport.h }, "viewport", viewport, `${phone.scrollWidth} px wide in ${phone.clientWidth} px`);
  }
  const offSide = (id: string, rect: Rect): void => {
    const out = sidewaysOut(rect, viewport);
    if (out > ON_SCREEN_TOLERANCE_PX) report("off the side of the screen", id, rect, "viewport", viewport, `${shown(out)} px outside`);
  };
  for (const c of phone.containers) if (c.rect.w > 0 && c.rect.h > 0) offSide(c.id, c.rect);
  // Seats and controls wholly off screen are the worst case, so isCounted is not asked. The band's controls have their own rule below.
  for (const s of reading.items) if (s.groups.includes("seat-plate") && !s.animating && !s.hidden && s.opacity > 0.05 && s.rect.w > 0) offSide(s.id, s.rect);
  for (const c of phone.controls) if (!c.inBand && !c.animating && !c.hidden && c.opacity > 0.05 && c.rect.w > 1 && c.rect.h > 1) offSide(c.id, c.rect);
  for (const c of phone.controls) {
    if (c.animating || c.hidden || c.rect.w <= 0 || c.rect.h <= 0) continue;
    if (isCounted(c.rect, c.hidden, c.opacity, viewport) && Math.min(c.hit.w, c.hit.h) < MIN_HIT_PX - HIT_TOLERANCE_PX) {
      report(`hit area under ${MIN_HIT_PX}x${MIN_HIT_PX}`, c.id, c.rect, "minimum", { x: c.hit.x, y: c.hit.y, w: MIN_HIT_PX, h: MIN_HIT_PX }, `hit area ${shown(c.hit.w)}x${shown(c.hit.h)}`);
    }
    // isCounted leaves out what is wholly off screen; an action button there is the worst case, so this rule does not ask it.
    const out = Math.max(viewport.x - c.rect.x, viewport.y - c.rect.y, c.rect.x + c.rect.w - viewport.x - viewport.w, c.rect.y + c.rect.h - viewport.y - viewport.h);
    if (c.inBand && out > ON_SCREEN_TOLERANCE_PX) report("action control not fully on screen", c.id, c.rect, "viewport", viewport, `${shown(out)} px outside`);
  }
  for (const t of phone.texts) {
    if (t.animating || t.px >= MIN_TEXT_PX - TEXT_TOLERANCE_PX) continue;
    const none = { x: 0, y: 0, w: 0, h: 0 };
    report(`text under ${MIN_TEXT_PX} px`, t.id, none, "minimum", none, `${shown(t.px)} px`);
  }
  if (stage !== null) {
    for (const b of phone.band) {
      const across = Math.min(b.rect.x + b.rect.w, stage.x + stage.w) - Math.max(b.rect.x, stage.x);
      const down = Math.min(b.rect.y + b.rect.h, stage.y + stage.h) - Math.max(b.rect.y, stage.y);
      if (Math.min(across, down) > STAGE_TOLERANCE_PX) report("action area over the stage", b.id, b.rect, "stage", stage, `${shown(down)} px over it`);
    }
  }
  return problems;
}

/** Pure: the problems of one reading of a page. */
export function problemsOfReading(reading: PageReading, moment: string, prefix: string): LayoutProblem[] {
  const items = countedItems(reading);
  const ids = new Set(items.map((i) => i.id));
  return [...layoutProblemsOf(items, reading.stage, reading.viewport, moment), ...phoneProblemsOf(reading, moment)].map((p) => ({ ...p, a: `${prefix}:${p.a}`, b: ids.has(p.b) ? `${prefix}:${p.b}` : p.b }));
}

/** One reading of the page as the rules take it; earlierSeat.ts applies them to the cashier's rows, which `checkLayout` does not look into. */
export async function readLayout(page: Page): Promise<PageReading> {
  return (await page.evaluate(COLLECT_JS)) as PageReading;
}

/** Pure: under an open sheet only what is over or beside it is left to judge; the stage is covered. */
const seen = (reading: PageReading): PageReading =>
  reading.phone?.sheetOpen !== true ? reading : { ...reading, stage: null, phone: null, items: reading.items.filter((i) => i.groups.some((g) => OVER_SHEET_GROUPS.includes(g))) };

/** Reads the layout of one page and returns its problems; a page that cannot be read (closing, navigating) has none. `onMeasured` tells that the table was really there to judge. */
export async function checkLayout(page: Page, moment: string, prefix: string, onMeasured?: () => void): Promise<LayoutProblem[]> {
  try {
    const reading = seen((await page.evaluate(COLLECT_JS)) as PageReading);
    if (reading.stage !== null) onMeasured?.();
    const found = problemsOfReading(reading, moment, prefix);
    if (animatingCount(reading) + phoneCount(reading) === 0) return found;
    // An element mid-animation is not judged now; the page is read again once the animation has had time to settle.
    await new Promise((resolve) => setTimeout(resolve, ANIMATION_RECHECK_MS));
    const again = problemsOfReading(seen((await page.evaluate(COLLECT_JS)) as PageReading), moment, prefix);
    return [...found, ...dedupeProblems(found, again)];
  } catch {
    return [];
  }
}
