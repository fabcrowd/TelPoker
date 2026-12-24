// The dashboard's two charts, as SVG drawn on the server. There is no viewBox: positions along the width are percentages
// and positions along the height are pixels, so that the text keeps its 12 px on a phone as on a wide screen.
import { html, type Html } from "./html";
import { count } from "./layout";

export interface Point {
  /** A UTC day, YYYY-MM-DD. */
  key: string;
  value: number;
}
export interface Bar {
  name: string;
  value: number;
  /** Shown after the name. */
  note?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MAX_RULES = 4;
/** 24 px of the widest page (1280 px), which is as thick as a mark may get. */
const MAX_COLUMN_PCT = (24 / 1280) * 100;
const COLUMN_SHARE = 0.8;
/** Kept free of columns at the left for the value labels. */
const GUTTER_PCT = 10;
const TOP = 20;
const PLOT = 130;
const BASE = TOP + PLOT;
/** Day labels sit on two lines by turns: on one line, two weeks of a 90-day chart are narrower than a date on a phone. */
const DAY_LINES = [BASE + 16, BASE + 32] as const;
const COLUMNS_HEIGHT = BASE + 38;
const DAY_STEP = 14;
/** The columns a value label can reach over on a phone, where 90 columns are about 3 px each. */
const LABEL_SPAN = 8;
const ROW = 40;
const BAR = 16;
/** The rest of the width is for the number after the longest bar. */
const LONGEST_PCT = 82;

const pct = (n: number): string => `${Number(n.toFixed(3))}%`;
const px = (n: number): number => Number(n.toFixed(1));

/** The values of the hairlines above the baseline: at most four, at 1, 2 or 5 times a power of ten. */
export function ticks(largest: number): number[] {
  if (largest <= 0) return [];
  for (let power = 1; ; power *= 10) {
    for (const step of [power, 2 * power, 5 * power]) {
      const n = Math.ceil(largest / step);
      if (n <= MAX_RULES) return Array.from({ length: n }, (_, i) => (i + 1) * step);
    }
  }
}

const dayName = (key: string): string => `${MONTHS[Number(key.slice(5, 7)) - 1] ?? ""} ${Number(key.slice(8, 10))}`;

const svg = (label: string, height: number, body: readonly Html[]): Html =>
  html`<svg class="chart" role="img" aria-label="${label}" width="100%" height="${height}">${body}</svg>`;

export function columns({ label, points }: { label: string; points: readonly Point[] }): Html {
  const axis = html`<line class="axis" x1="0" x2="100%" y1="${BASE}" y2="${BASE}"/>`;
  const marks = ticks(Math.max(0, ...points.map((p) => p.value)));
  const top = marks.at(-1);
  const slot = (100 - GUTTER_PCT) / Math.max(1, points.length);
  const width = Math.min(slot * COLUMN_SHARE, MAX_COLUMN_PCT);
  const left = (i: number): number => GUTTER_PCT + i * slot + (slot - width) / 2;
  const height = (value: number): number => (top === undefined ? 0 : Math.max(value > 0 ? 1 : 0, (value / top) * PLOT));

  const rules = marks.map((mark) => {
    const y = px(BASE - height(mark));
    return html`<line class="rule" x1="0" x2="100%" y1="${y}" y2="${y}"/><text class="label" x="0" y="${px(y - 3)}">${count(mark)}</text>`;
  });
  const drawn = points.map((p, i) =>
    p.value <= 0
      ? html``
      : html`<rect class="bar" x="${pct(left(i))}" y="${px(BASE - height(p.value))}" width="${pct(width)}" height="${px(height(p.value))}"><title>${dayName(p.key)}: ${count(p.value)}</title></rect>`,
  );

  const last = points.length - 1;
  // A label within half a step of the last one would run into it.
  const labeled = points.map((_, i) => i).filter((i) => i === last || (i % DAY_STEP === 0 && last - i >= DAY_STEP / 2));
  const days = labeled.map((i, n) => {
    const anchor = i === 0 ? "start" : i === last ? "end" : "middle";
    const x = i === 0 ? left(i) : i === last ? left(i) + width : left(i) + width / 2;
    return html`<text class="label" x="${pct(x)}" y="${DAY_LINES[n % 2] ?? DAY_LINES[0]}" text-anchor="${anchor}">${dayName(points[i]?.key ?? "")}</text>`;
  });

  const newest = points[last];
  // The label is right-aligned over the last columns, so it must clear the tallest of those it covers.
  const cleared = Math.max(0, ...points.slice(-LABEL_SPAN).map((p) => height(p.value)));
  const note =
    top === undefined || newest === undefined
      ? html`<text class="label" x="50%" y="${TOP + PLOT / 2}" text-anchor="middle">No data yet</text>`
      : html`<text class="value" x="${pct(left(last) + width)}" y="${px(BASE - cleared - 4)}" text-anchor="end">${count(newest.value)}</text>`;

  return svg(label, COLUMNS_HEIGHT, [...rules, ...drawn, axis, note, ...days]);
}

export function bars({ label, rows }: { label: string; rows: readonly Bar[] }): Html {
  const largest = Math.max(0, ...rows.map((r) => r.value));
  const height = largest > 0 ? rows.length * ROW : ROW;
  const axis = html`<line class="axis" x1="0" x2="0" y1="0" y2="${height}"/>`;
  if (largest <= 0) return svg(label, height, [axis, html`<text class="label" x="8" y="24">No data yet</text>`]);

  const drawn = rows.map((r, i) => {
    const y = i * ROW + 19;
    const width = (r.value / largest) * LONGEST_PCT;
    const name = r.note === undefined ? r.name : `${r.name} · ${r.note}`;
    return html`<text class="label" x="6" y="${y - 5}">${name}</text>${
      r.value > 0 && html`<rect class="bar" x="0" y="${y}" width="${pct(width)}" height="${BAR}" tabindex="0"><title>${name}: ${count(r.value)}</title></rect>`
    }<text class="value" x="${pct(width)}" dx="6" y="${y + 12}">${count(r.value)}</text>`;
  });
  return svg(label, height, [...drawn, axis]);
}
