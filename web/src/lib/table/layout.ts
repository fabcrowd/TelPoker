// Stage geometry (UI-DESIGN 5.2, docs/design/prototype/view.mjs). The stage has a fixed design size and is scaled to fit.
/** "short" is a phone on its side: the narrow stage's small pieces ("port") on a wide, low table. */
export type LayoutName = "land" | "port" | "short";
export type Side = "c" | "l" | "r" | "t";
export type Point = readonly [number, number];

export interface Layout {
  w: number;
  h: number;
  table: { l: number; t: number; w: number; h: number };
  deck: Point;
  pot: Point;
  board: Point;
  hero: Point;
  name: Point;
  lamp: Point;
  /** The six-seat positions tuned on the canvas, starting from the viewer and running clockwise. */
  seats: Point[];
  side: Side[];
  bets: Point[];
  dealer: Point[];
}

export const LAYOUTS: Record<LayoutName, Layout> = {
  land: {
    w: 1440, h: 724, table: { l: 150, t: 84, w: 1140, h: 510 },
    // Tuned with seatLayout.test.ts: every tag, bet and revealed card has room of its own at every card size and text size.
    seats: [[720, 640], [158, 446], [290, 135], [720, 70], [1150, 135], [1282, 446]],
    side: ["c", "l", "l", "t", "r", "r"],
    // The top seat's bet stands clear of the "Main x · Side y" line under the pot (potSplitBox).
    bets: [[720, 404], [440, 404], [414, 284], [906, 236], [1026, 284], [1000, 404]],
    dealer: [[566, 640], [100, 398], [232, 87], [660, 34], [1208, 87], [1340, 398]],
    deck: [562, 219], pot: [720, 200], board: [720, 322], hero: [720, 522], name: [720, 238], lamp: [720, 480],
  },
  // A tall oval the width of the screen: the hero's cards lie low inside it, the board above them.
  port: {
    w: 390, h: 580, table: { l: 4, t: 14, w: 382, h: 552 },
    seats: [[195, 533], [42, 390], [42, 145], [195, 46], [348, 145], [348, 390]],
    side: ["c", "l", "l", "t", "r", "r"],
    // Each bet stands by its own plate: over the lower side seats, just inside the upper ones, under the top one and over the viewer's
    // cards. These are for a seated viewer at the medium card size; standing() moves the two that depend on the viewer.
    bets: [[195, 374], [46, 326], [124, 214], [195, 128], [266, 214], [344, 326]],
    dealer: [[60, 533], [96, 415], [100, 78], [252, 20], [294, 76], [294, 415]],
    deck: [132, 60], pot: [195, 163], board: [195, 269], hero: [195, 442], name: [195, 90], lamp: [195, 400],
  },
  // Drawn close to 1:1 beside the action column (FLAT_QUERY). The viewer's cards stand right of their plate: there is no height above it.
  short: {
    w: 560, h: 380, table: { l: 18, t: 22, w: 524, h: 336 },
    seats: [[215, 336], [50, 244], [50, 126], [280, 44], [510, 126], [510, 244]],
    side: ["c", "l", "l", "t", "r", "r"],
    bets: [[220, 268], [136, 262], [138, 118], [394, 66], [422, 118], [424, 262]],
    dealer: [[104, 320], [106, 196], [106, 66], [208, 20], [454, 66], [454, 196]],
    deck: [184, 64], pot: [280, 152], board: [280, 220], hero: [420, 336], name: [280, 90], lamp: [280, 310],
  },
};

/**
 * The upright phone's oval for a room too short for the tall one: the same stage width and the same pieces, set closer. Its cards are
 * drawn at the small size whatever the card setting says.
 */
export const LOW_PORT: Layout = {
  ...LAYOUTS.port,
  // 530: a 390 x 664 screen under the top bar and over the controls draws the plates' text at 11px. A 360 x 640 one draws it at
  // about 10.6px: no shorter oval holds every tag, bet and bubble apart (seatLayout.test.ts).
  // Its oval is as much narrower as it is shorter (the tall one's shape), however wide the stage is drawn: the side seats sit on and over
  // the rail. A change of the room's height, as when a browser's bars come back, then only changes the table's size.
  h: 530, table: { l: 21.5, t: 14, w: 347, h: 502 },
  seats: [[195, 486], [42, 345], [42, 132], [195, 44], [348, 132], [348, 345]],
  bets: [[195, 332], [47, 270], [77, 196], [195, 140], [313, 196], [343, 270]],
  dealer: [[60, 486], [96, 372], [100, 80], [252, 20], [294, 76], [294, 372]],
  pot: [195, 182], board: [195, 250], hero: [195, 396], lamp: [195, 360],
};

/**
 * The upright phone's stage for its room: the tall oval, or the low one where the tall one's height would draw its text under its readable
 * size. A low room has width to spare at both sides, which the low oval takes: its text is then large against the stage.
 */
export const portraitStage = (width: number, height: number): Layout =>
  height / LAYOUTS.port.h < Math.min(width / LAYOUTS.port.w, PORT_LOW_UNDER) ? widePort(Math.max(PORT_LOW_MIN_W, Math.round((width / height) * LOW_PORT.h))) : LAYOUTS.port;
const PORT_LOW_UNDER = 0.75;
/** The low oval as the upright phone draws it is at least this wide: at 390, on a 320 x 568 screen, a watcher's side bets met the board. */
const PORT_LOW_MIN_W = 410;
/** The widest the low oval is drawn, in stage px. */
export const LOW_PORT_MAX_W = 560;

/** The low oval at another width: the side seats and their bets move apart, everything else stays in the middle. */
export function widePort(width: number): Layout {
  const w = Math.max(LOW_PORT.w, Math.min(LOW_PORT_MAX_W, width));
  const extra = w - LOW_PORT.w;
  if (extra === 0) return LOW_PORT;
  const middle = ([x, y]: Point): Point => [x + extra / 2, y];
  // A side point keeps its distance to its own edge, plus `inward` of the new width.
  const spread = (inward: number) => (p: Point): Point => (p[0] === LOW_PORT.w / 2 ? middle(p) : [p[0] < LOW_PORT.w / 2 ? p[0] + extra * inward : p[0] + extra * (1 - inward), p[1]]);
  return {
    ...LOW_PORT,
    w,
    table: { ...LOW_PORT.table, l: LOW_PORT.table.l + extra / 2 },
    seats: LOW_PORT.seats.map(spread(SIDE_SEAT_INWARD)),
    // The bets over the lower side seats move with their plates. Those just inside the upper seats move in a little more: wider, the low
    // oval is also drawn smaller, so a bet is wider against it and needs more room beside its plate.
    bets: LOW_PORT.bets.map((p, seat) => (seat === 2 || seat === 4 ? spread(UPPER_BET_INWARD) : spread(SIDE_SEAT_INWARD))(p)),
    // The plates grow wider than their seats move in, so the dealer button moves in further to stay clear of them.
    dealer: LOW_PORT.dealer.map((p, seat) => (seat === 3 ? middle(p) : spread(SIDE_DEALER_INWARD)(p))),
    deck: middle(LOW_PORT.deck), pot: middle(LOW_PORT.pot), board: middle(LOW_PORT.board), hero: middle(LOW_PORT.hero), name: middle(LOW_PORT.name), lamp: middle(LOW_PORT.lamp),
  };
}
/** How much of the widened oval's extra width a side seat, and an upper side bet, moves towards the middle. */
const SIDE_SEAT_INWARD = 0.13;
const UPPER_BET_INWARD = 0.3;
const SIDE_DEALER_INWARD = 0.26;
/** The low oval at any width. */
export const isLowPort = (layout: Pick<Layout, "h">): boolean => layout.h === LOW_PORT.h;

export interface SeatSlots {
  seats: Point[];
  side: Side[];
  bets: Point[];
  dealer: Point[];
}

const BET_FRACTION = 0.62;
const DEALER_FRACTION = 0.2;
const SIDE_MARGIN = 40;

const lerp = (from: Point, to: Point, t: number): Point => [Math.round(from[0] + (to[0] - from[0]) * t), Math.round(from[1] + (to[1] - from[1]) * t)];

/** Seat positions for `count` seats, viewer at the bottom, clockwise. Six and two seats use the tuned canvas values. */
export function seatSlots(layout: Layout, count: number): SeatSlots {
  if (count === 6) return { seats: layout.seats, side: layout.side, bets: layout.bets, dealer: layout.dealer };
  // Heads-up takes the six-seat bottom and top: the ellipse below is taller than the narrow stage and put both seats off it.
  if (count === 2) {
    const ends = <T>(all: T[]): T[] => [all[0] as T, all[3] as T];
    return { seats: ends(layout.seats), side: ends(layout.side), bets: ends(layout.bets), dealer: ends(layout.dealer) };
  }
  const cx = layout.w / 2;
  const cy = layout.table.t + layout.table.h / 2;
  const rx = layout.table.w / 2 + 0.06 * layout.table.w;
  const ry = layout.table.h / 2 + 0.12 * layout.table.h;
  const seats: Point[] = [];
  for (let k = 0; k < count; k++) {
    const angle = Math.PI / 2 + (2 * Math.PI * k) / count;
    seats.push([Math.round(cx + rx * Math.cos(angle)), Math.round(cy + ry * Math.sin(angle))]);
  }
  const side = seats.map((s, k): Side => (k === 0 ? "c" : s[0] < cx - SIDE_MARGIN ? "l" : s[0] > cx + SIDE_MARGIN ? "r" : s[1] < cy ? "t" : "c"));
  return { seats, side, bets: seats.map((s) => lerp(s, layout.board, BET_FRACTION)), dealer: seats.map((s) => lerp(s, layout.board, DEALER_FRACTION)) };
}

/** Where a table seat is drawn: the viewer's own seat is slot 0 (bottom centre), the others follow clockwise. */
export const slotOf = (seat: number, viewerSeat: number | null, count: number): number => (((seat - (viewerSeat ?? 0)) % count) + count) % count;

/** The largest the stage may be drawn at: a bigger window than the design size gets a bigger table, but never a blown-up one. */
export const MAX_STAGE_SCALE = 1.3;

/**
 * The scale down to which stage text is enlarged so it stays readable (`--fit` in the CSS). Under it everything shrinks together, so a
 * layout that holds at this scale holds at every smaller one: 0.65 is a 1280 px window with the drawer open, 0.75 a 360 x 740 phone.
 */
export const MIN_TEXT_FIT: Record<LayoutName, number> = { land: 0.65, port: 0.75, short: 0.75 };
export const textFit = (name: LayoutName, scale: number): number => Math.max(MIN_TEXT_FIT[name], scale);
/** Under this scale the wide stage's plates drop the "TEL" unit and some padding, so the enlarged stack still fits (`data-tight`). */
export const TIGHT_FIT = 0.8;

/** The height of the mark in the logo printed on the felt, in the stage's own pixels. */
export const FELT_MARK_PX = 30;
/** The smallest the horizontal lockup may be drawn on screen (docs/design/brand/README.md, "Minimum size"). */
export const LOCKUP_MIN_PX = 20;
/** The felt print's size at a stage scale: it grows on a small stage, so the lockup never falls under its minimum on screen. */
export const feltMarkPx = (scale: number): number => Math.max(FELT_MARK_PX, Math.ceil(LOCKUP_MIN_PX / scale));

export interface StageFit {
  s: number;
  x: number;
  y: number;
}

/** Scales the fixed-size stage to the room: the limiting side decides, and the stage is centered in the other. */
export function fitStage(width: number, height: number, layout: Pick<Layout, "w" | "h">): StageFit {
  const s = Math.min(MAX_STAGE_SCALE, Math.min(width / layout.w, height / layout.h));
  if (!(s > 0)) return { s: 1, x: 0, y: 0 };
  return { s, x: (width - layout.w * s) / 2, y: (height - layout.h * s) / 2 };
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const BAND_PAD = 24;
export const BAND_GAP = 16;
export const BAND_MAIN_MAX = 800;
export const LOG_COLUMN_W = 216;
export const LOG_STRIP_H = 36;
export const BAND_MIN_H = 176;

export interface BandLayout {
  /** "column": a left column (queued actions) and a right column (your hand) flank the action content. "strip": the band is too narrow, so the content takes the full width and the hand log is a one-line row above it. */
  mode: "column" | "strip";
  /** The left column in column mode; the one-line log row in strip mode. */
  log: Box;
  main: Box;
  /** The right column ("Your hand") in column mode; empty in strip mode. */
  right: Box;
}

export const BAND_MAIN_MIN = 560;

/** Where the action band puts its columns for a band `width` px wide. No two boxes share space. */
export function bandLayout(width: number): BandLayout {
  const inner = width - 2 * BAND_PAD;
  const sides = 2 * (LOG_COLUMN_W + BAND_GAP);
  if (inner >= BAND_MAIN_MIN + sides) {
    const main = Math.min(BAND_MAIN_MAX, inner - sides);
    const x0 = BAND_PAD + (inner - (main + sides)) / 2;
    return {
      mode: "column",
      log: { x: x0, y: 0, w: LOG_COLUMN_W, h: BAND_MIN_H },
      main: { x: x0 + LOG_COLUMN_W + BAND_GAP, y: 0, w: main, h: BAND_MIN_H },
      right: { x: x0 + LOG_COLUMN_W + BAND_GAP + main + BAND_GAP, y: 0, w: LOG_COLUMN_W, h: BAND_MIN_H },
    };
  }
  const w = Math.max(0, inner);
  return { mode: "strip", log: { x: BAND_PAD, y: 0, w, h: LOG_STRIP_H }, main: { x: BAND_PAD, y: LOG_STRIP_H, w, h: BAND_MIN_H - LOG_STRIP_H }, right: { x: BAND_PAD, y: BAND_MIN_H, w: 0, h: 0 } };
}

/** The widest window with the narrow stage and the phone's action area (`max-width: 899px` in Table.module.css, and in TablePage). */
export const PORTRAIT_MAX_PX = 899;

/**
 * A phone on its side: the "short" stage with the action area as a column beside it (the same query in Table.module.css and
 * lamplight.css). The large phones are over 900 px wide this way up, and the desktop layout draws them a felt a few dozen pixels high.
 */
export const FLAT_QUERY = "(max-width: 999px) and (max-height: 500px) and (orientation: landscape)";
/** Every window with a phone's layout, upright or on its side. */
export const PHONE_QUERY = `(max-width: ${PORTRAIT_MAX_PX}px), ${FLAT_QUERY}`;

/** A phone's layout held upright: PHONE_QUERY without FLAT_QUERY (the same query in Table.module.css and lamplight.css). */
export const UPRIGHT_QUERY = `(max-width: ${PORTRAIT_MAX_PX}px) and (orientation: portrait), (max-width: ${PORTRAIT_MAX_PX}px) and (min-height: 501px)`;

/**
 * The action area under the narrow stage, top to bottom: the clock's line and one line for the hand with the seconds (a status message
 * takes the hand's place), the presets, the amount row with the slider and the three buttons. While the player waits, the queue buttons
 * (two rows) stand at the bottom of the same height.
 * These are the sizes of the "phone's action area" rules in Table.module.css and lamplight.css.
 */
export const PORTRAIT_BAND = { minH: 166, border: 2, padTop: 6, padBottom: 2, gap: 2, line: 18, slider: 44, presets: 44, buttons: 44, queueButton: 44 } as const;

export interface PortraitBand {
  /** What the player's own turn needs, and what the waiting player's queue needs. The band is `minH` tall in both, so nothing jumps. */
  turn: number;
  queue: number;
  height: number;
}

export function portraitBand(): PortraitBand {
  const b = PORTRAIT_BAND;
  const frame = b.border + b.padTop + b.padBottom;
  const turn = frame + b.line + b.slider + b.presets + b.buttons + 3 * b.gap;
  const queue = frame + b.line + 2 * b.queueButton + 2 * b.gap;
  return { turn, queue, height: Math.max(b.minH, turn, queue) };
}

export const boxesIntersect = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const COMPACT_LOG_W = 250;
export const COMPACT_LOG_H = 136;
export const COMPACT_LOG_MARGIN = 10;

/** The "This hand" panel's box in stage coordinates: the stage's bottom-right corner, inside it, clear of seats, the hero's cards and the bets. */
export function compactLogBox(layout: Pick<Layout, "w" | "h">): Box {
  return { x: layout.w - COMPACT_LOG_W - COMPACT_LOG_MARGIN, y: layout.h - COMPACT_LOG_H - COMPACT_LOG_MARGIN, w: COMPACT_LOG_W, h: COMPACT_LOG_H };
}

export const CHAT_DOCK_W = 340;
/** More seats than this leave no free corner for the chat; the bar's button still carries its badge. */
export const CHAT_DOCK_MAX_SEATS = 6;

/** The chat's box on the wide stage: the bottom-left corner, across from the "This hand" panel. */
export function chatDockBox(layout: Pick<Layout, "h">): Box {
  return { x: COMPACT_LOG_MARGIN, y: layout.h - COMPACT_LOG_H - COMPACT_LOG_MARGIN, w: CHAT_DOCK_W, h: COMPACT_LOG_H };
}

// The panel's rows, as Table.module.css draws them (.compactLog, .compactHead, .compactLines, .compactStreet).
const COMPACT_LOG_FRAME = 2 * (8 + 1);
const COMPACT_LOG_HEAD_H = 30;
const COMPACT_LOG_HEAD_GAP = 6;
const COMPACT_LOG_ACTION_H = 19;
const COMPACT_LOG_STREET_H = 18;
const COMPACT_LOG_ROW_GAP = 2;

/** How tall the "This hand" panel must be for this many action lines and street dividers. */
export const compactLogRowsHeight = (actions: number, streets: number): number =>
  COMPACT_LOG_FRAME + COMPACT_LOG_HEAD_H + COMPACT_LOG_HEAD_GAP + actions * COMPACT_LOG_ACTION_H + streets * COMPACT_LOG_STREET_H + Math.max(0, actions + streets - 1) * COMPACT_LOG_ROW_GAP;

/** Largest card widths the stage CSS uses (lamplight.css --c-board, --c-hero, --c-opp at their "l" size), per layout, so boxes hold at every card size. */
const CARD_RATIO = 1.4;
const BOARD_GAP = { land: 10, port: 6, short: 10 } as const;
export type CardSize = "s" | "m" | "l";
const CARD_W = {
  land: { s: { board: 56, hero: 86, deck: 34 }, m: { board: 68, hero: 104, deck: 40 }, l: { board: 86, hero: 120, deck: 48 } },
  // The upright phone starts small (medium is the default): the room between the board and the cards is the bets'.
  port: { s: { board: 40, hero: 54, deck: 24 }, m: { board: 45, hero: 59, deck: 28 }, l: { board: 58, hero: 90, deck: 32 } },
  short: { s: { board: 32, hero: 40, deck: 22 }, m: { board: 36, hero: 46, deck: 24 }, l: { board: 40, hero: 52, deck: 26 } },
} as const;
/** The hero's two cards are fanned (-6deg and 5deg in Stage.tsx FAN), overlap by a quarter card, and lift 8px on hover (Table.module.css). */
const HERO_FAN_DEG = [6, 5] as const;
const HERO_OVERLAP = 0.25;
const HERO_LIFT = 8;
const HERO_CLEARANCE = 6;
const BOARD_CLEARANCE = 8;
const POT_BOX = { land: { w: 122, h: 60 }, port: { w: 82, h: 42 }, short: { w: 82, h: 42 } } as const;
/** The stage sizes tell the three designs apart: every box below takes only the layout. The widened low oval is told by its height. */
const stageName = (layout: Pick<Layout, "w"> & { h?: number }): LayoutName => (layout.w > 600 ? "land" : layout.w > 400 && layout.h !== LOW_PORT.h ? "short" : "port");
const sizes = (layout: Pick<Layout, "w">, cs: CardSize = "l") => CARD_W[stageName(layout)][cs];

/** A turned pair's height, as a card `c` wide is drawn in the viewer's hand. */
const heroTall = (c: number): number => Math.max(...HERO_FAN_DEG.map((d) => c * CARD_RATIO * Math.cos((d * Math.PI) / 180) + c * Math.sin((d * Math.PI) / 180)));

/** From the viewer's seat point up to the lower edge of their cards, on the tall and the low upright oval. */
const HERO_ABOVE_SEAT = { tall: 47, low: 50 } as const;
/** From the viewer's seat point up to a watcher's bet, over their plate. */
const WATCH_BET_ABOVE = { tall: 58, low: 68 } as const;
const WATCH_NOTE_ABOVE = 31;
const HELD_BET_ASIDE = 136;
/** From the top of the viewer's lifted cards up to the middle of their bet. */
const BET_ABOVE_CARDS = 16;

/**
 * The upright phone's stage as this viewer has it: the viewer's cards stand on their plate at whatever size they are, their bet directly
 * over the cards, and a watcher's bet over the plate at the bottom. The other stages do not change.
 */
export function standing(layout: Layout, cs: CardSize, seated: boolean, held = false): Layout {
  if (stageName(layout) !== "port") return layout;
  const oval = layout.h === LOW_PORT.h ? "low" : "tall";
  const [x, y] = layout.seats[0] as Point;
  const tall = heroTall(CARD_W.port[cs].hero);
  const cards = Math.round(y - HERO_ABOVE_SEAT[oval] - tall / 2);
  // A player who left mid-hand still has cards there, over what is now an ordinary seat: its bet stands beside that seat's own cards,
  // so that it is neither over the departed player's nor read as theirs.
  if (held && !seated) return { ...layout, hero: [layout.hero[0], cards], bets: [[x + HELD_BET_ASIDE, y], ...layout.bets.slice(1)] };
  const bet: Point = [x, seated ? Math.round(cards - tall / 2 - HERO_LIFT - BET_ABOVE_CARDS) : y - WATCH_BET_ABOVE[oval]];
  // A watcher has no cards there: that place holds the felt's hand number, which stands over their bet.
  const hero: Point = [layout.hero[0], seated ? cards : bet[1] - WATCH_NOTE_ABOVE];
  return { ...layout, hero, bets: [bet, ...layout.bets.slice(1)] };
}

export function boardBox(layout: Pick<Layout, "board" | "w">, cs: CardSize = "l"): Box {
  const c = sizes(layout, cs).board;
  const w = 5 * c + 4 * BOARD_GAP[stageName(layout)];
  const h = c * CARD_RATIO;
  return { x: layout.board[0] - w / 2, y: layout.board[1] - h / 2, w, h };
}

/** The hero's cards as the browser draws them: the bounding box of the two rotated cards, plus the hover lift above. */
export function heroCardsBox(layout: Pick<Layout, "hero" | "w">, cs: CardSize = "l"): Box {
  const c = sizes(layout, cs).hero;
  const h = c * CARD_RATIO;
  const rad = (deg: number): number => (deg * Math.PI) / 180;
  const tall = Math.max(...HERO_FAN_DEG.map((d) => h * Math.cos(rad(d)) + c * Math.sin(rad(d))));
  const wide = c * (2 - HERO_OVERLAP) + h * Math.sin(rad(Math.max(...HERO_FAN_DEG)));
  return { x: layout.hero[0] - wide / 2, y: layout.hero[1] - tall / 2 - HERO_LIFT, w: wide, h: tall + HERO_LIFT };
}

export function deckBox(layout: Pick<Layout, "deck" | "w">, cs: CardSize = "l"): Box {
  const c = sizes(layout, cs).deck;
  const h = c * CARD_RATIO;
  return { x: layout.deck[0] - c / 2, y: layout.deck[1] - h / 2, w: c, h };
}

export function potBox(layout: Pick<Layout, "pot" | "w">): Box {
  const { w, h } = POT_BOX[stageName(layout)];
  return { x: layout.pot[0] - w / 2, y: layout.pot[1] - h / 2, w, h };
}

// The live "Main x · Side y" line under the pot (.potSplit) and the chip pile left of the total (.potPile). Both hang off the pot, so the total never moves.
const POT_SPLIT = { land: { dy: 28, w: 236, h: 18 }, port: { dy: 22, w: 164, h: 15 }, short: { dy: 22, w: 164, h: 15 } } as const;
const POT_PILE = { half: 70, dy: 11, w: 26, h: 39 } as const;
const POT_PILE_GAP = 10;

export function potSplitBox(layout: Pick<Layout, "pot" | "w">): Box {
  const s = POT_SPLIT[stageName(layout)];
  return { x: layout.pot[0] - s.w / 2, y: layout.pot[1] + s.dy, w: s.w, h: s.h };
}

/** The pile beside a pot total as wide as the wide stage expects (140px). The narrow stage draws no pile: the bets need the room. */
export function potChipsBox(layout: Pick<Layout, "pot">): Box {
  const p = POT_PILE;
  return { x: layout.pot[0] - p.half - POT_PILE_GAP - p.w, y: layout.pot[1] + p.dy - p.h / 2, w: p.w, h: p.h };
}

/** The pots still to be awarded (.potChips), right of the pot on the wide stage: two tags one above the other. The narrow stage has no room and shows their sum as the pot. */
const REMAINING_POTS = { dx: 90, dy: -10, w: 114, h: 52 } as const;
export function remainingPotsBox(layout: Pick<Layout, "pot">): Box {
  const r = REMAINING_POTS;
  return { x: layout.pot[0] + r.dx, y: layout.pot[1] + r.dy, w: r.w, h: r.h };
}

/** Text widths in em, measured in the table's font: a bet's amount and an action tag, in TEL ("0.049485", "RAISE TO 0.01234") and in big blinds ("1234.5 BB", "RAISE TO 1234.5 BB"; on the narrow stage bets up to "999.5 BB"). */
export type AmountUnits = "tel" | "bb";
const BET_EM = { land: { tel: 4.08, bb: 4.45 }, port: { tel: 4.08, bb: 3.9 }, short: { tel: 4.08, bb: 3.9 } } as const;
const TAG_EM = { land: { tel: 9.9, bb: 10.6 }, port: { tel: 3.2, bb: 3.2 }, short: { tel: 3.2, bb: 3.2 } } as const;

/** A bet's chips and amount (.tp-bet): at most five chips. */
export function betBox(layout: Pick<Layout, "w">, at: Point, fit: number, units: AmountUnits = "tel"): Box {
  const land = stageName(layout) === "land";
  const w = land ? 26 + 6 + 16 + BET_EM.land[units] * Math.max(14, 12 / fit) : 14 + 2 + 6 + BET_EM[stageName(layout)][units] * 12;
  const h = land ? 39 : 28;
  return { x: at[0] - w / 2, y: at[1] - h / 2, w, h };
}

const NOTE_FONT = (fit: number): number => Math.max(11, Math.min(17, 12 / fit));
/** The hero's "Cards match chain" note: beside the cards on the wide stage, on one line between the cards and the plate on the narrow one (.commit). */
export function heroNoteBox(layout: Pick<Layout, "hero" | "w">, cs: CardSize, fit: number): Box {
  const c = sizes(layout, cs).hero;
  const half = { w: (c * (2 - HERO_OVERLAP)) / 2, h: (c * CARD_RATIO) / 2 };
  // On the short stage the note stands above the viewer's plate, left of the cards (.commit on .tp-stage.short).
  if (stageName(layout) === "short") {
    const w = 12.1 * Math.max(11, 11 / fit) + 16;
    return { x: layout.hero[0] - 213 - w / 2, y: layout.hero[1] - 53, w, h: 18 };
  }
  // On the upright phone it is a 20 px sign beside the cards, where the check mark stands (.chainMark).
  if (stageName(layout) === "port") return { x: layout.hero[0] + half.w + 7, y: layout.hero[1] + half.h - 20 / fit, w: 20 / fit, h: 20 / fit };
  return { x: layout.hero[0] + half.w + 14, y: layout.hero[1] - half.h, w: 12.1 * NOTE_FONT(fit) + 16, h: Math.max(22, 1.3 * NOTE_FONT(fit) + 4) };
}

const RESULT_LINE_H = 18;
const RESULT_PAD = 4;
const RESULT_GAP = 2;
/** The widest result box: it ends before the cards revealed at the side seats. A longer line is cut with an ellipsis (the action area has it whole). */
const RESULT_MAX_W = { land: 672, port: 226, short: 226 } as const;

const resultHeight = (n: number): number => 2 * RESULT_PAD + n * RESULT_LINE_H + (n - 1) * RESULT_GAP;

export interface ResultRowPlan {
  box: Box;
  /** Pot lines that show; the rest become "+N more". */
  shown: number;
  more: number;
}

/**
 * The result box, anchored to the board: its top is 8px under the board's bottom and it grows downward. At most two pot lines show, and
 * fewer when the strip down to the hero's rotated, lifted cards (6px clearance) cannot hold them; the rest become "+N more". Its width is the
 * most it may take (RESULT_MAX_W); the real box sizes to its content, centred on the board.
 */
export function resultRowPlan(layout: Pick<Layout, "board" | "hero" | "w">, lines = 1, cs: CardSize = "l"): ResultRowPlan {
  const board = boardBox(layout, cs);
  const boardBottom = board.y + board.h;
  const heroTop = heroCardsBox(layout, cs).y;
  const room = heroTop - HERO_CLEARANCE - (boardBottom + BOARD_CLEARANCE);
  const want = Math.max(1, Math.min(2, lines));
  const shown = want === 2 && room < resultHeight(2) ? 1 : want;
  const w = RESULT_MAX_W[stageName(layout)];
  // Normally 8px under the board; on a tight layout (the portrait stage) it moves up, to no closer than 2px to the board, to keep the hero clearance.
  const h = resultHeight(shown);
  const y = Math.max(boardBottom + 2, Math.min(boardBottom + BOARD_CLEARANCE, heroTop - HERO_CLEARANCE - h));
  return { box: { x: layout.board[0] - w / 2, y, w, h }, shown, more: Math.max(0, lines - shown) };
}

export function resultRowBox(layout: Pick<Layout, "board" | "hero" | "w">, lines = 1, cs: CardSize = "l"): Box {
  return resultRowPlan(layout, lines, cs).box;
}

/** Whether one box lies fully inside the stage. */
export function insideStage(box: Box, layout: Pick<Layout, "w" | "h">): boolean {
  return box.x >= 0 && box.y >= 0 && box.x + box.w <= layout.w && box.y + box.h <= layout.h;
}

const STAGE_MARGIN = 4;
/** How far a winning card is lifted (.tp-card.win); on the narrow stage only the board's cards are. */
export const WIN_LIFT = 8;

const SEAT_BOX = { land: { w: 148, heroW: 250, heroH: 112 }, port: { w: 80, heroW: 226, heroH: 84 }, short: { w: 96, heroW: 154, heroH: 70 } } as const;

/** How tall another player's seat is drawn (avatar and plate). Its text grows as the stage is scaled down (the "readable minimums" in lamplight.css). */
export function seatHeight(layout: Pick<Layout, "w">, fit: number): number {
  return stageName(layout) === "land"
    ? 46 + 26 + 1.45 * Math.max(15, 14 / fit) + 1.15 * Math.max(22, 18 / fit)
    : 28 + 20 + 1.25 * Math.max(11, 11.2 / fit) + 1.15 * Math.max(13, 12 / fit);
}

export function seatPlateBox(layout: Pick<Layout, "w">, at: Point, isHero: boolean, fit: number): Box {
  const s = SEAT_BOX[stageName(layout)];
  const [w, h] = isHero ? [s.heroW, s.heroH] : [s.w, seatHeight(layout, fit)];
  return { x: at[0] - w / 2, y: at[1] - h / 2, w, h };
}

// Two cards at a seat (.cardsRow): the second overlaps the first by 0.45 of a card and is turned 5deg about its centre.
const PAIR_STEP = 0.55;
const PAIR_W = 1 + PAIR_STEP;
const TURN = { side: 0.059, top: 0.041, w: 1.118, h: 1.482 } as const;

/** The two cards of a pair as the browser draws them, `lift` px of room above included (the winning lift). */
function pairBoxes(x: number, y: number, c: number, lift: number): readonly [Box, Box] {
  return [
    { x, y: y - lift, w: c, h: c * CARD_RATIO + lift },
    { x: x + (PAIR_STEP - TURN.side) * c, y: y - TURN.top * c - lift, w: TURN.w * c, h: TURN.h * c + lift },
  ];
}

/** Where the CSS puts a pair of cards `c` wide at a seat (.cardsBox): beside the plate; on the narrow stage beside the avatar of a side seat. */
function cardsOrigin(layout: Pick<Layout, "w">, at: Point, side: Side, c: number, fit: number): Point {
  const plate = seatPlateBox(layout, at, false, fit);
  const right = plate.x + plate.w;
  // The short stage puts them left of the bottom plate: its tag stands on the right.
  if (side === "c") return [stageName(layout) === "short" ? plate.x - 6 - PAIR_W * c : right + 6, plate.y + 30];
  if (stageName(layout) !== "land" && side !== "t") return [side === "l" ? at[0] + 10 : at[0] - 10 - PAIR_W * c, plate.y - 6];
  // The upright phone's top cards reach less far over the plate, so an eight-figure stack is read whole.
  return [side === "r" ? plate.x + 12 - PAIR_W * c : right - (stageName(layout) === "port" ? 6 : 12), plate.y + 34];
}

/** The two face-down cards at a seat. */
export function opponentCards(layout: Pick<Layout, "w">, at: Point, side: Side, cs: CardSize, fit: number): readonly [Box, Box] {
  const c = sizes(layout, cs).deck;
  const [x, y] = cardsOrigin(layout, at, side, c, fit);
  return pairBoxes(x, y, c, 0);
}

/** A revealed card's width as a share of the hero's (.cardsRowRevealed). */
const REVEAL_SCALE = { land: 0.8, short: 0.7 } as const;
/** The upright phone's revealed cards keep their own widths (--c-shown): another player's shown cards did not get smaller. */
const PORT_SHOWN_W = { s: 37, m: 42, l: 45 } as const;
const revealW = (layout: Pick<Layout, "w">, cs: CardSize): number => {
  const name = stageName(layout);
  return name === "port" ? PORT_SHOWN_W[cs] : sizes(layout, cs).hero * REVEAL_SCALE[name];
};
/** On the narrow stage a side seat's revealed cards stand on its avatar and end just above its name. */
const PORT_NAME_TOP = 41;

/**
 * The shift (stage px) from where the CSS puts a seat's revealed cards to where they belong: on the narrow stage over the side seat's
 * avatar, because nothing else is free there; and always inside the stage, with the turned card and the winning lift counted.
 */
export function revealShift(layout: Pick<Layout, "w" | "h">, at: Point, side: Side, cs: CardSize = "l", fit = 1): Point {
  const name = stageName(layout);
  const c = revealW(layout, cs);
  const from = cardsOrigin(layout, at, side, c, fit);
  const overAvatar = name !== "land" && (side === "l" || side === "r");
  const top = at[1] - seatHeight(layout, fit) / 2;
  const [x, y] = overAvatar ? [at[0] - 0.8 * c, top + PORT_NAME_TOP - (TURN.h - TURN.top) * c] : from;
  const [first, second] = pairBoxes(x, y, c, name === "land" ? WIN_LIFT : 0);
  const [l, r, t, b] = [first.x, second.x + second.w, second.y, second.y + second.h];
  const dx = l < STAGE_MARGIN ? STAGE_MARGIN - l : Math.min(0, layout.w - STAGE_MARGIN - r);
  const dy = t < STAGE_MARGIN ? STAGE_MARGIN - t : Math.min(0, layout.h - STAGE_MARGIN - b);
  return [x + dx - from[0], y + dy - from[1]];
}

/** The two revealed cards of a seat, where they are drawn, with room for the winning lift. */
export function revealedCards(layout: Pick<Layout, "w" | "h">, at: Point, side: Side, cs: CardSize = "l", fit = 1): readonly [Box, Box] {
  const name = stageName(layout);
  const c = revealW(layout, cs);
  const [x, y] = cardsOrigin(layout, at, side, c, fit);
  const [dx, dy] = revealShift(layout, at, side, cs, fit);
  return pairBoxes(x + dx, y + dy, c, name === "land" ? WIN_LIFT : 0);
}

/** Where a seat's action tag hangs: under the seat, over it, or right of the plate (.tagSlot[data-place] in Table.module.css). */
export type TagPlace = "below" | "above" | "beside" | "left";
const TAG_GAP_BELOW = 4;
export const TAG_GAP = 8;
const TAG_STACK_GAP = 4;
/** Between a tag and the cards at its seat, in px on the screen. */
const TAG_CARD_GAP = 8;

/**
 * The viewer's own tag sits beside the plate, because the hole cards are above it and the stage ends below it. Another player at the
 * bottom gets the tag above. On the narrow stage the upper side seats have the board under them, so theirs is above too.
 */
export function tagPlace(layout: Pick<Layout, "board" | "w">, at: Point, side: Side, isHero: boolean): TagPlace {
  if (isHero) return "beside";
  // The short stage has the board and the result right over its bottom seat.
  // On the upright phone it stands left of the watcher's plate: their bet is right over it, and their cards are on its right.
  if (side === "c") return stageName(layout) === "short" ? "beside" : stageName(layout) === "port" ? "left" : "above";
  return stageName(layout) !== "land" && side !== "t" && at[1] < layout.board[1] ? "above" : "below";
}

/** What a seat's tag must keep clear of: `edge` holds that side of the tag `inset` px inside the seat's own edge; `lift` moves a tag above the seat further up. */
export interface TagAnchor {
  edge: "left" | "right" | null;
  inset: number;
  lift: number;
}

/**
 * A low oval's stage widened past WIDE_STAGE_W is drawn small for a short screen: the Chat and Menu buttons, which keep their size, then
 * reach CORNER_BUTTON_CLEAR stage px into it from each side.
 */
const CORNER_BUTTON_CLEAR = 104;
const WIDE_STAGE_W = 450;
/**
 * Tags and the cards beside the plate share one plan: with cards on show the tag ends TAG_CARD_GAP screen px before them, however wide
 * its text is. The top seat of the narrow stage has cards that near while they are face down too.
 */
export function tagAnchor(layout: Pick<Layout, "board" | "w" | "h">, at: Point, side: Side, cs: CardSize, fit: number, revealed: boolean): TagAnchor {
  const port = stageName(layout) !== "land";
  const none: TagAnchor = { edge: null, inset: 0, lift: 0 };
  const plate = seatPlateBox(layout, at, false, fit);
  // A tag beside its plate is clear of the cards already, and an edge here would draw it back over the plate.
  const place = tagPlace(layout, at, side, false);
  if (place === "left" || place === "beside") return none;
  // On the low oval the Chat and Menu buttons lie over the felt's upper corners, so the upper side seats' tags start further in.
  if (!revealed && isLowPort(layout) && layout.w > WIDE_STAGE_W && (side === "l" || side === "r") && at[1] < layout.board[1]) {
    const inset = CORNER_BUTTON_CLEAR - (side === "l" ? plate.x : layout.w - plate.x - plate.w);
    if (inset > 0) return { edge: side === "l" ? "left" : "right", inset, lift: 0 };
  }
  if (!revealed && !(port && side === "t")) return none;
  const [first, second] = revealed ? revealedCards(layout, at, side, cs, fit) : opponentCards(layout, at, side, cs, fit);
  const gap = TAG_CARD_GAP / fit;
  if (port && (side === "l" || side === "r")) return tagPlace(layout, at, side, false) === "above" ? { ...none, lift: plate.y - second.y } : none;
  return side === "r" ? { edge: "left", inset: second.x + second.w + gap - plate.x, lift: 0 } : { edge: "right", inset: plate.x + plate.w - (first.x - gap), lift: 0 };
}

/** A seat's tags: "live" is one action ("Raise to 0.01234"; on the narrow stage the word alone), "result" is what the hand paid ("Uncalled 0.0385"; on the narrow stage on two lines). */
export type TagKind = "live" | "result";
const PORT_TAG_MAX_W = { seat: 80, hero: 70 } as const;

/** The room a seat's tags may take, at their widest text. `leaving` adds the "Leaving" tag in a row of its own; the top seat has no room for it and shows it only when it has no other tag. */
export function tagBox(layout: Pick<Layout, "board" | "w" | "h">, at: Point, side: Side, isHero: boolean, o: { fit: number; cs?: CardSize; kind?: TagKind; revealed?: boolean; leaving?: boolean; units?: AmountUnits }): Box {
  const { fit, cs = "l", kind = "live", revealed = false, leaving = false, units = "tel" } = o;
  const land = stageName(layout) === "land";
  const font = land ? Math.max(12, 11 / fit) : Math.max(11, 11.1 / fit);
  const maxW = PORT_TAG_MAX_W[isHero ? "hero" : "seat"];
  const w = land ? TAG_EM.land[units] * font + 20 : kind === "result" ? maxW : TAG_EM[stageName(layout)][units] * font + 10;
  const h = (land ? 26 : kind === "result" ? 2 * 1.2 * font + 2 : 20) + (leaving && side !== "t" ? TAG_STACK_GAP + (land ? 24 : 20) : 0);
  const seat = seatPlateBox(layout, at, isHero, fit);
  const place = tagPlace(layout, at, side, isHero);
  if (place === "beside") return { x: seat.x + seat.w + TAG_GAP, y: at[1] - h / 2, w, h };
  if (place === "left") return { x: seat.x - TAG_GAP - w, y: at[1] - h / 2, w, h };
  const anchor = tagAnchor(layout, at, side, cs, fit, revealed);
  const x = anchor.edge === "right" ? seat.x + seat.w - anchor.inset - w : anchor.edge === "left" ? seat.x + anchor.inset : at[0] - w / 2;
  return { x, y: place === "above" ? seat.y - anchor.lift - TAG_GAP - h : seat.y + seat.h + TAG_GAP_BELOW, w, h };
}

/** Where a player's speech bubble hangs, in stage coordinates: one horizontal and one vertical edge, so it grows away from the portrait. */
export interface BubblePlace {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  /** `left` is the middle of the bubble. */
  centered?: boolean;
  /** The edge of the bubble its tail stands on: the one that faces the speaker's plate. */
  tail: "top" | "bottom" | "left" | "right";
  /** The point the tail aims at: the middle of the speaker's plate. */
  aim: { x: number; y: number };
  maxWidth: number;
  /** How many lines of text its place holds. */
  lines: number;
}

/** The older bubbles that a newer one would lie on: their line is in the chat. `items`: every bubble, with its message's id. */
export function bubblesUnder(items: readonly { id: number; box: Box }[]): Set<number> {
  const kept: Box[] = [];
  const under = new Set<number>();
  for (const { id, box } of [...items].sort((a, b) => b.id - a.id)) {
    if (kept.some((other) => boxesIntersect(box, other))) under.add(id);
    else kept.push(box);
  }
  return under;
}

/** The card size a stage draws until the player changes it. */
const defaultCards = (layout: Pick<Layout, "w" | "h">): CardSize => (isLowPort(layout) ? "s" : stageName(layout) === "port" ? "m" : "l");

/** A bubble's width on the wide stage. */
const BUBBLE_LAND_W = 240;
/**
 * The shapes a phone's bubble may take, width by lines, the best first. A lower seat beside the viewer's cards has no room for three
 * wide lines, so two wide ones come before three narrow ones. A later group is taken only where none of an earlier one has a place; the
 * last is for a small stage, where the text keeps its size on the screen and less of it shows.
 */
const BUBBLE_SHAPES = [[[200, 3], [170, 3], [200, 2], [140, 3]], [[120, 3], [100, 3]], [[200, 1], [170, 2], [140, 1], [120, 1], [100, 1], [80, 1]]] as const;
export const BUBBLE_LINES = 3;
/** The most a phone's bubble stands off its speaker's plate, and the room a felt corner's button takes, in stage px. */
const BUBBLE_FAR = 30;
const CORNER = { w: 52, h: 46 } as const;
/** How finely a free place is looked for where none of the usual ones is free. */
const BUBBLE_STEP = 4;
/** The width on the screen of an eight-figure stack at the least size a phone's plate draws it. */
const PLATE_TEXT_PX = 61;
const PLATE_SLACK = 6;
/** How far down a phone's seat box the middle of its name and stack is drawn. */
const PLATE_MIDDLE = 0.6;
/** The font, line height and padding of .bubble in Chat.module.css, in stage px; the width of an average character in ems. */
const BUBBLE_TEXT = { land: { min: 14, floor: 13, line: 1.35, padX: 20, padY: 8 }, narrow: { min: 11, floor: 11.1, line: 1.3, padX: 14, padY: 6 } } as const;
const BUBBLE_CHAR_EM = 0.52;
const BUBBLE_WIDE_EM = 0.62;
const bubbleText = (layout: Pick<Layout, "w">, fit: number) => {
  const t = stageName(layout) === "land" ? BUBBLE_TEXT.land : BUBBLE_TEXT.narrow;
  return { ...t, font: Math.max(t.min, t.floor / fit) };
};
export const bubbleHeight = (layout: Pick<Layout, "w">, fit: number, lines: number = BUBBLE_LINES): number => {
  const t = bubbleText(layout, fit);
  return Math.ceil(lines * t.font * t.line + t.padY);
};
/** About how many characters a bubble of this width shows in its lines. */
export const bubbleChars = (layout: Pick<Layout, "w">, maxWidth: number, fit: number, lines: number = BUBBLE_LINES): number => {
  const t = bubbleText(layout, fit);
  return Math.floor((lines * (maxWidth - t.padX)) / (t.font * BUBBLE_CHAR_EM));
};

/**
 * At the speaker's portrait. It may cover a neighbor's tags for the seconds it is up (on the wide stage their bet too), and never
 * another seat's name and stack, a phone's bets, the viewer's cards, the pot or the board. The first free place near the plate is taken,
 * the widest first.
 * `seats`: the portraits of the table's seats, the viewer's first. `read`: the stage's own scale, with no floor. `cs`: the size the
 * cards are drawn at (the upright phone starts at medium; its low oval has the small one only).
 */
export function bubblePlace(layout: Layout, at: Point, side: Side, isHero: boolean, fit: number, seats: readonly Point[] = layout.seats, read: number = fit, cs: CardSize = defaultCards(layout)): BubblePlace {
  const name = stageName(layout);
  const seat = seatPlateBox(layout, at, isHero, fit);
  // On a phone the name and stack are the lower part of the seat's box, under the portrait: the tail aims at them.
  const aim = { x: seat.x + seat.w / 2, y: seat.y + seat.h * (name === "land" ? 0.5 : PLATE_MIDDLE) };
  // On a small stage a plate's text is kept readable, and an eight-figure stack then makes the plate wider than its usual width.
  const widened = (box: Box): Box => {
    if (name === "land") return box;
    // Its drawn height does not sit exactly on the box either: a few px of slack above and below.
    const w = Math.max(box.w, Math.ceil(PLATE_TEXT_PX / read));
    return { x: box.x - (w - box.w) / 2, w, y: box.y - PLATE_SLACK, h: box.h + 2 * PLATE_SLACK };
  };
  const plates = seats.flatMap((p, i) => (p[0] === at[0] && p[1] === at[1] ? [] : [widened(seatPlateBox(layout, p, i === 0, fit))]));
  const own = heroCardsBox(layout, cs);
  const board = boardBox(layout, cs);
  // The felt's top corners hold the upright phone's Chat and Menu buttons.
  const corners = name === "port" ? [0, layout.w - CORNER.w].map((x) => ({ x, y: 0, ...CORNER })) : [];
  // A phone's bets stand by their plates, and tell whose they are only while they are seen.
  const bets = name === "land" ? [] : seatSlots(layout, seats.length).bets.map((p) => betBox(layout, p, fit));
  // A tag beside the speaker's own plate stands where a phone's bubble looks first.
  const place = tagPlace(layout, at, side, isHero);
  const tag = name !== "land" && (place === "left" || place === "beside") ? [tagBox(layout, at, side, isHero, { fit: read, cs, kind: "result" })] : [];
  const taken = [potBox(layout), potSplitBox(layout), board, own, ...corners, ...plates, ...bets, ...tag];
  const free = (box: Box): boolean => insideStage(box, layout) && !taken.some((other) => boxesIntersect(box, other));
  /** The tail stands on the edge that faces the plate. */
  const tailOf = (box: Box): BubblePlace["tail"] => {
    if (box.y + box.h <= seat.y + 4) return "bottom";
    if (box.y >= seat.y + seat.h - 4) return "top";
    if (box.x >= seat.x + seat.w - 4) return "left";
    if (box.x + box.w <= seat.x + 4) return "right";
    // It lies over a part of the plate. With its middle past one end of the plate, the seat is to that side, not above or below.
    const middle = box.x + box.w / 2;
    if (middle < seat.x) return "right";
    if (middle > seat.x + seat.w) return "left";
    return box.y + box.h / 2 < seat.y + seat.h / 2 ? "bottom" : "top";
  };
  if (name === "land") {
    // The wide stage has a place of its own at every seat.
    const maxWidth = BUBBLE_LAND_W;
    const h = bubbleHeight(layout, read);
    const centre = Math.max(maxWidth / 2 + 2, Math.min(layout.w - maxWidth / 2 - 2, at[0]));
    const usual: Omit<BubblePlace, "tail" | "aim" | "maxWidth" | "lines"> = isHero
      ? { right: seat.x + 10, bottom: at[1] - 30 }
      : side === "c"
        ? { right: at[0] - 26, top: seat.y }
        : side === "t"
          ? { left: at[0] + 26, top: Math.max(2, seat.y - 4) }
          : // Over a high seat there is not the height for three lines: it then hangs under the plate's top, toward the felt's edge.
            seat.y - 2 < h
            ? side === "l"
              ? { right: Math.max(maxWidth + 2, seat.x + 10), top: 2 }
              : { left: Math.min(layout.w - maxWidth - 2, seat.x + seat.w - 10), top: 2 }
            : // Centered over the portrait, and pulled in from the stage's edge at a seat near it.
              { left: centre, centered: true, bottom: seat.y - 2 };
    const box = boxOfPlace(usual, maxWidth, h);
    if (!plates.some((other) => boxesIntersect(box, other))) return { ...usual, tail: tailOf(box), aim, maxWidth, lines: BUBBLE_LINES };
  }
  // Where it may stand for a height, nearest the speaker first: each with the edge that stays at the seat when the text is short.
  const heights = (h: number): { y: number; edge: "top" | "bottom" }[] =>
    isHero
      ? [{ y: own.y + own.h + 2, edge: "top" }, { y: seat.y + seat.h - h, edge: "bottom" }, { y: seat.y - h - 2, edge: "bottom" }, { y: layout.h - h - 2, edge: "bottom" }]
      : [{ y: seat.y - h - 2, edge: "bottom" }, { y: seat.y + seat.h + 2, edge: "top" }, { y: board.y + board.h + 1, edge: "top" }, { y: seat.y, edge: "top" }, { y: seat.y + seat.h - h, edge: "bottom" }, { y: 2, edge: "top" }];
  const within = (x: number, w: number): number => Math.max(2, Math.min(layout.w - 2 - w, x));
  const placed = (box: Box, edge: "top" | "bottom", lines: number): BubblePlace => {
    const tail = tailOf(box);
    // A short text is drawn smaller than its box, and keeps one edge. Over the plate, that must not carry it to the other side.
    const middled = { left: box.x + box.w / 2, centered: true };
    const across =
      tail === "left" ? (box.x >= seat.x + seat.w - 4 ? { left: box.x } : middled)
      : tail === "right" ? (box.x + box.w <= seat.x + 4 ? { right: box.x + box.w } : middled)
      : side === "r" ? { right: box.x + box.w } : side === "l" ? { left: box.x } : middled;
    const level = box.y < seat.y + seat.h - 4 && box.y + box.h > seat.y + 4;
    const kept = level && (tail === "top" || tail === "bottom") ? (tail === "bottom" ? "top" : "bottom") : edge;
    return { ...across, ...(kept === "top" ? { top: box.y } : { bottom: box.y + box.h }), tail, aim, maxWidth: box.w, lines };
  };
  const apartOf = (box: Box): number => Math.max(seat.y - (box.y + box.h), box.y - (seat.y + seat.h), seat.x - (box.x + box.w), box.x - (seat.x + seat.w));
  const shapeGroups = name === "land" ? [[[BUBBLE_LAND_W, BUBBLE_LINES], [200, BUBBLE_LINES]] as const] : BUBBLE_SHAPES;
  for (const shapes of shapeGroups) {
    for (const [maxWidth, lines] of shapes) {
      const h = bubbleHeight(layout, read, lines);
      const beside = [seat.x - maxWidth - 2, seat.x + seat.w + 2];
      const xs = side === "l" ? [within(seat.x, maxWidth), 2] : side === "r" ? [within(seat.x + seat.w - maxWidth, maxWidth), layout.w - 2 - maxWidth] : [within(at[0] - maxWidth / 2, maxWidth), ...beside];
      for (const { y, edge } of heights(h)) {
        for (const x of xs) {
          const box = { x, y, w: maxWidth, h };
          if (apartOf(box) <= BUBBLE_FAR && free(box)) return placed(box, edge, lines);
        }
      }
      // None of the usual places: the free one nearest the plate, looked for step by step.
      let best: Box | null = null;
      for (let y = Math.max(0, seat.y - h - BUBBLE_FAR); y <= seat.y + seat.h + BUBBLE_FAR; y += BUBBLE_STEP) {
        for (let x = Math.max(2, seat.x - maxWidth - BUBBLE_FAR); x <= seat.x + seat.w + BUBBLE_FAR; x += BUBBLE_STEP) {
          const box = { x, y, w: maxWidth, h };
          if (apartOf(box) <= BUBBLE_FAR && free(box) && (best === null || apartOf(box) < apartOf(best))) best = box;
        }
      }
      if (best !== null) return placed(best, best.y + h / 2 < aim.y ? "bottom" : "top", lines);
    }
  }
  return { left: CORNER.w, top: 2, tail: "bottom", aim, maxWidth: 100, lines: BUBBLE_LINES };
}

/** The box of a place, at a width and a height. */
function boxOfPlace(p: Pick<BubblePlace, "left" | "right" | "top" | "bottom" | "centered">, w: number, h: number): Box {
  return { x: p.right !== undefined ? p.right - w : (p.left ?? 0) - (p.centered ? w / 2 : 0), y: p.bottom !== undefined ? p.bottom - h : (p.top ?? 0), w, h };
}

/** A bubble at its widest and highest, as .bubble in Chat.module.css draws it. */
export function bubbleBox(layout: Layout, at: Point, side: Side, isHero: boolean, fit: number, seats?: readonly Point[], chars?: number, read?: number, cs?: CardSize): Box {
  const p = bubblePlace(layout, at, side, isHero, fit, seats, read, cs);
  // A short text makes a narrow bubble of one line. The width of a character is taken on the wide side here.
  const size = read ?? fit;
  const t = bubbleText(layout, size);
  const one = chars === undefined ? Infinity : Math.ceil(chars * t.font * BUBBLE_WIDE_EM + t.padX);
  return one < p.maxWidth ? boxOfPlace(p, one, bubbleHeight(layout, size, 1)) : boxOfPlace(p, p.maxWidth, bubbleHeight(layout, size, p.lines));
}

/** Whether a bubble would cover the cards the seat has just shown. It then stays away: the cards matter more, and the message is in the chat beside the felt. */
export const bubbleOverRevealed = (layout: Layout, at: Point, side: Side, cs: CardSize, fit: number, seats?: readonly Point[], read?: number): boolean =>
  revealedCards(layout, at, side, cs, fit).some((card) => boxesIntersect(card, bubbleBox(layout, at, side, false, fit, seats, undefined, read, cs)));
