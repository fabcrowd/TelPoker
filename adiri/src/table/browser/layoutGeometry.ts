// The geometry of the layout check, pure: no page, no DOM. `layoutCheck.ts` collects rectangles in the page and hands them here.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Two rectangles may overlap by this many px (in either axis) before it counts. */
export const OVERLAP_TOLERANCE_PX = 2;
/** A card's width over its height lies between these; outside them it is squeezed or stretched. */
export const CARD_ASPECT = { min: 0.6, max: 0.8 } as const;
/** Text may be this many px wider than its box (rounding) before it counts as cut. */
export const CUT_TEXT_TOLERANCE_PX = 1;

export interface Overlap {
  x: number;
  y: number;
}

/** The overlap of two rectangles in each axis, in px; 0 for an axis in which they do not overlap. */
export function overlapOf(a: Rect, b: Rect): Overlap {
  const x = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return { x: Math.max(0, x), y: Math.max(0, y) };
}

/** True when the rectangles overlap by more than `tolerance` px in both axes. */
export function intersects(a: Rect, b: Rect, tolerance: number = OVERLAP_TOLERANCE_PX): boolean {
  const o = overlapOf(a, b);
  return o.x > tolerance && o.y > tolerance;
}

export const aspectOf = (width: number, height: number): number => (height > 0 ? width / height : Number.NaN);

/** True when a card's laid-out width/height is outside the allowed range (a squeezed card). */
export function badAspect(width: number, height: number): boolean {
  const a = aspectOf(width, height);
  return !(a >= CARD_ASPECT.min && a <= CARD_ASPECT.max);
}

/** True when `inner` is not inside `outer`, allowing `tolerance` px on every edge. */
export function isOutside(inner: Rect, outer: Rect, tolerance: number = OVERLAP_TOLERANCE_PX): boolean {
  return inner.x < outer.x - tolerance || inner.y < outer.y - tolerance || inner.x + inner.w > outer.x + outer.w + tolerance || inner.y + inner.h > outer.y + outer.h + tolerance;
}

/** True when the text of a box is wider than the box (it is cut or overflows). */
export const isCutText = (scrollWidth: number, clientWidth: number): boolean => scrollWidth > clientWidth + CUT_TEXT_TOLERANCE_PX;

/** True when an element is visible enough to count: it has a size, is not hidden, is not near transparent and touches the viewport. */
export function isCounted(rect: Rect, hidden: boolean, opacity: number, viewport: Rect): boolean {
  if (rect.w <= 0 || rect.h <= 0 || hidden || opacity <= 0.05) return false;
  return overlapOf(rect, viewport).x > 0 && overlapOf(rect, viewport).y > 0;
}

export interface LayoutItem {
  /** A name that tells a person which element it is, e.g. seat-2-action or board-card-1. */
  id: string;
  /** The groups the element belongs to (see the rules). */
  groups: string[];
  rect: Rect;
  /** The seat the element belongs to, for the rules between different seats. */
  seat?: number;
  /** Laid-out size before any transform, for the card aspect. */
  offset?: { w: number; h: number };
  /** For the cut-text rule. */
  scroll?: { scrollWidth: number; clientWidth: number };
}

export interface LayoutProblem {
  rule: string;
  a: string;
  b: string;
  rectA: Rect;
  rectB: Rect;
  moment: string;
  /** The measured value, for a person; two readings of the same problem may differ in it. */
  detail?: string;
}

/** One pair rule: items of group `a` against items of group `b`; with `a === b` every pair inside the group; `otherSeat` limits it to different seats. */
export interface PairRule {
  rule: string;
  a: string;
  b: string;
  otherSeat?: boolean;
  /** Limits the rule to items of one seat. */
  ownSeat?: boolean;
}

/** The stage's own groups: elements of these groups must lie inside the stage. */
export const STAGE_GROUPS = ["seat-plate", "tag", "bet", "card", "result", "pot", "deck", "board", "compact-log", "speech"] as const;

export const PAIR_RULES: readonly PairRule[] = [
  { rule: "key-chip over lobby balance", a: "key-chip", b: "lobby" },
  { rule: "top bar controls overlap", a: "top-control", b: "top-control" },
  { rule: "drawer tabs overlap", a: "drawer-control", b: "drawer-control" },
  { rule: "drawer strip over drawer controls", a: "drawer-strip", b: "drawer-control" },
  { rule: "vote notice over a top bar control", a: "vote-notice", b: "top-control" },
  { rule: "vote notice over drawer controls", a: "vote-notice", b: "drawer-control" },
  { rule: "vote notice over drawer strip", a: "vote-notice", b: "drawer-strip" },
  { rule: "vote notice over seat plate", a: "vote-notice", b: "seat-plate" },
  { rule: "vote notice over card", a: "vote-notice", b: "card" },
  { rule: "vote notice over action tag", a: "vote-notice", b: "tag" },
  { rule: "vote notice over bet amount", a: "vote-notice", b: "bet" },
  { rule: "vote notice over pot", a: "vote-notice", b: "pot" },
  { rule: "vote notice over action bar buttons", a: "vote-notice", b: "action-button" },
  { rule: "result line over board card", a: "result", b: "board-card" },
  { rule: "result line over deck", a: "result", b: "deck" },
  { rule: "result line over pot", a: "result", b: "pot" },
  { rule: "result line over seat plate", a: "result", b: "seat-plate" },
  { rule: "result line over hole or revealed card", a: "result", b: "seat-card" },
  { rule: "action tag over card", a: "tag", b: "card" },
  { rule: "action tag over seat plate", a: "tag", b: "seat-plate" },
  { rule: "action tags overlap", a: "tag", b: "tag" },
  { rule: "action tag over deck", a: "tag", b: "deck" },
  // The word "Pot" stands above the amount, so a tag from above reaches it first and the rules on the amount stay silent.
  { rule: "action tag over pot label", a: "tag", b: "pot-label" },
  { rule: "seat plate over dealer chip", a: "seat-plate", b: "dealer" },
  { rule: "bet amount over deck", a: "bet", b: "deck" },
  { rule: "pot over board card", a: "pot", b: "board-card" },
  { rule: "pot over action tag", a: "pot", b: "tag" },
  { rule: "pot over bet amount", a: "pot", b: "bet" },
  { rule: "pot over seat plate", a: "pot", b: "seat-plate" },
  { rule: "pot over hole or revealed card", a: "pot", b: "seat-card" },
  { rule: "pot over deck", a: "pot", b: "deck" },
  { rule: "compact log over seat plate", a: "compact-log", b: "seat-plate" },
  { rule: "compact log over card", a: "compact-log", b: "card" },
  { rule: "compact log over bet tag", a: "compact-log", b: "tag" },
  { rule: "compact log over bet amount", a: "compact-log", b: "bet" },
  { rule: "compact log over action band", a: "compact-log", b: "band" },
  { rule: "speech bubble over board card", a: "speech", b: "board-card" },
  { rule: "speech bubble over action tag", a: "speech", b: "tag", ownSeat: true },
  { rule: "speech bubble over bet amount", a: "speech", b: "bet" },
  { rule: "speech bubble over pot", a: "speech", b: "pot" },
  { rule: "speech bubble over the corner panels", a: "speech", b: "compact-log" },
  { rule: "speech bubble over another seat's plate", a: "speech", b: "seat-plate", otherSeat: true },
  { rule: "speech bubble over another seat's cards", a: "speech", b: "seat-card", otherSeat: true },
  { rule: "hand log over action bar", a: "hand-log", b: "action-bar" },
  { rule: "hand log over turn line", a: "hand-log", b: "turn-line" },
  { rule: "cards of one seat over another seat's plate", a: "seat-card", b: "seat-plate", otherSeat: true },
  { rule: "cards of one seat over another seat's cards", a: "seat-card", b: "seat-card", otherSeat: true },
  { rule: "seat cards over board", a: "seat-card", b: "board-card" },
  { rule: "action bar buttons overlap", a: "action-button", b: "action-button" },
];

const sameItem = (x: LayoutItem, y: LayoutItem): boolean => x.id === y.id;

/** Pure: every pair of items the rules forbid to overlap, with the pair's rectangles rounded to integers. */
export function pairProblems(items: readonly LayoutItem[], rules: readonly PairRule[], moment: string): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  for (const r of rules) {
    const as = items.filter((i) => i.groups.includes(r.a));
    const bs = items.filter((i) => i.groups.includes(r.b));
    for (const [ia, x] of as.entries()) {
      for (const [ib, y] of bs.entries()) {
        if (sameItem(x, y)) continue;
        if (r.a === r.b && ib <= ia) continue;
        if (r.otherSeat === true && (x.seat === undefined || y.seat === undefined || x.seat === y.seat)) continue;
        if (r.ownSeat === true && x.seat !== y.seat) continue;
        if (!intersects(x.rect, y.rect)) continue;
        problems.push({ rule: r.rule, a: x.id, b: y.id, rectA: roundRect(x.rect), rectB: roundRect(y.rect), moment });
      }
    }
  }
  return problems;
}

/** Pure: squeezed cards, cut text, and items outside the stage or the viewport. */
export function shapeProblems(items: readonly LayoutItem[], stage: Rect | null, viewport: Rect, moment: string): LayoutProblem[] {
  const problems: LayoutProblem[] = [];
  const own = (i: LayoutItem, rule: string, outer: Rect): LayoutProblem => ({ rule, a: i.id, b: "outer", rectA: roundRect(i.rect), rectB: roundRect(outer), moment });
  for (const i of items) {
    if (i.groups.includes("card") && i.offset !== undefined && badAspect(i.offset.w, i.offset.h)) {
      problems.push({ rule: `card aspect outside ${CARD_ASPECT.min}-${CARD_ASPECT.max}`, a: i.id, b: `${aspectOf(i.offset.w, i.offset.h).toFixed(2)}`, rectA: roundRect(i.rect), rectB: roundRect(i.rect), moment });
    }
    if (i.scroll !== undefined && isCutText(i.scroll.scrollWidth, i.scroll.clientWidth)) {
      problems.push({ rule: "text is cut", a: i.id, b: `${i.scroll.scrollWidth}>${i.scroll.clientWidth}`, rectA: roundRect(i.rect), rectB: roundRect(i.rect), moment });
    }
    if (isOutside(i.rect, viewport)) problems.push(own(i, "outside the viewport", viewport));
    else if (stage !== null && i.groups.some((g) => (STAGE_GROUPS as readonly string[]).includes(g)) && isOutside(i.rect, stage)) problems.push(own(i, "outside the stage", stage));
  }
  return problems;
}

export function roundRect(r: Rect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
}

/** Pure: the problems of one reading of a page. */
export function layoutProblemsOf(items: readonly LayoutItem[], stage: Rect | null, viewport: Rect, moment: string): LayoutProblem[] {
  return [...pairProblems(items, PAIR_RULES, moment), ...shapeProblems(items, stage, viewport, moment)];
}

/** A problem counts only when two readings at least this many ms apart both have it. */
export const READING_GAP_MS = 400;

/** Pure: the problems of the first reading that the second reading (taken at least READING_GAP_MS later) also has, by (rule, a, b). */
export function stableProblems(first: readonly LayoutProblem[], second: readonly LayoutProblem[]): LayoutProblem[] {
  const again = new Set(second.map((p) => `${p.rule}|${p.a}|${p.b}`));
  return first.filter((p) => again.has(`${p.rule}|${p.a}|${p.b}`));
}

/** Pure: a problem list without a second entry for the same (rule, a, b); the first one seen stays. */
export function dedupeProblems(existing: readonly LayoutProblem[], found: readonly LayoutProblem[]): LayoutProblem[] {
  const keys = new Set(existing.map((p) => `${p.rule}|${p.a}|${p.b}`));
  const fresh: LayoutProblem[] = [];
  for (const p of found) {
    const key = `${p.rule}|${p.a}|${p.b}`;
    if (keys.has(key)) continue;
    keys.add(key);
    fresh.push(p);
  }
  return fresh;
}

export const describeProblem = (p: LayoutProblem): string =>
  `${p.rule}: ${p.a} [${p.rectA.x},${p.rectA.y} ${p.rectA.w}x${p.rectA.h}] and ${p.b} [${p.rectB.x},${p.rectB.y} ${p.rectB.w}x${p.rectB.h}] at ${p.moment}${p.detail === undefined ? "" : ` (${p.detail})`}`;

/** Pure: whether the layout problems fail a run (the caller applies it on the fork only; the real chain reports them). */
export const layoutFails = (count: number): boolean => count > 0;

/** Pure: "Layout: N problems" and up to `cap` lines, with a last line that counts the rest. */
export function layoutReport(problems: readonly LayoutProblem[], cap: number = 40): string[] {
  const lines = [`Layout: ${problems.length} problem${problems.length === 1 ? "" : "s"}`];
  for (const p of problems.slice(0, cap)) lines.push(`  ${describeProblem(p)}`);
  if (problems.length > cap) lines.push(`  ... and ${problems.length - cap} more in layout.json`);
  return lines;
}
