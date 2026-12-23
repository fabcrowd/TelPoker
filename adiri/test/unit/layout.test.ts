import { describe, expect, it } from "vitest";
import { drawerNeedsClosing } from "../../src/table/browser/drawer.js";
import { isEdgeFrame } from "../../src/table/browser/film.js";
import { animatingCount, problemsOfReading, type PageReading, type RawItem } from "../../src/table/browser/layoutCheck.js";
import {
  aspectOf, badAspect, dedupeProblems, intersects, isCounted, isCutText, isOutside, layoutFails, layoutProblemsOf, layoutReport, overlapOf, type LayoutItem, type Rect,
} from "../../src/table/browser/layoutGeometry.js";

const VIEW: Rect = { x: 0, y: 0, w: 1440, h: 900 };
const STAGE: Rect = { x: 0, y: 60, w: 1440, h: 700 };
const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const item = (id: string, groups: string[], rect: Rect, extra: Partial<LayoutItem> = {}): LayoutItem => ({ id, groups, rect, ...extra });
const rules = (items: LayoutItem[]): string[] => layoutProblemsOf(items, STAGE, VIEW, "t").map((p) => p.rule);

describe("layout geometry", () => {
  it("intersects only when both axes overlap by more than 2 px", () => {
    expect(overlapOf(r(0, 0, 10, 10), r(8, 8, 10, 10))).toEqual({ x: 2, y: 2 });
    expect(intersects(r(0, 0, 10, 10), r(8, 8, 10, 10))).toBe(false);
    expect(intersects(r(0, 0, 10, 10), r(7, 7, 10, 10))).toBe(true);
    expect(intersects(r(0, 0, 10, 10), r(7, 20, 10, 10))).toBe(false);
    expect(intersects(r(0, 0, 10, 10), r(10, 0, 10, 10))).toBe(false);
  });

  it("flags a card whose width over height is outside 0.60 to 0.80", () => {
    expect(aspectOf(70, 100)).toBeCloseTo(0.7);
    expect(badAspect(70, 100)).toBe(false);
    expect(badAspect(60, 100)).toBe(false);
    expect(badAspect(80, 100)).toBe(false);
    expect(badAspect(50, 100)).toBe(true);
    expect(badAspect(90, 100)).toBe(true);
    expect(badAspect(10, 0)).toBe(true);
  });

  it("flags cut text and containment", () => {
    expect(isCutText(100, 100)).toBe(false);
    expect(isCutText(101, 100)).toBe(false);
    expect(isCutText(102, 100)).toBe(true);
    expect(isOutside(r(0, 0, 10, 10), r(0, 0, 100, 100))).toBe(false);
    expect(isOutside(r(-3, 0, 10, 10), r(0, 0, 100, 100))).toBe(true);
    expect(isOutside(r(95, 0, 10, 10), r(0, 0, 100, 100))).toBe(true);
  });

  it("counts an element only when it has a size, is shown, is not near transparent and touches the viewport", () => {
    expect(isCounted(r(10, 10, 5, 5), false, 1, VIEW)).toBe(true);
    expect(isCounted(r(10, 10, 0, 5), false, 1, VIEW)).toBe(false);
    expect(isCounted(r(10, 10, 5, 5), true, 1, VIEW)).toBe(false);
    expect(isCounted(r(10, 10, 5, 5), false, 0.05, VIEW)).toBe(false);
    expect(isCounted(r(2000, 10, 5, 5), false, 1, VIEW)).toBe(false);
    expect(isCounted(r(1438, 10, 20, 5), false, 1, VIEW)).toBe(true);
  });
});

describe("layout rules", () => {
  it("catches the key chip over the lobby balance, and two top bar controls", () => {
    expect(rules([item("key-chip", ["key-chip", "top-control"], r(100, 10, 80, 30)), item("lobby-balance", ["lobby", "top-control"], r(150, 10, 80, 30))])).toEqual([
      "key-chip over lobby balance",
      "top bar controls overlap",
    ]);
    expect(rules([item("mute-toggle", ["top-control"], r(100, 10, 80, 30)), item("toggle-drawer", ["top-control"], r(182, 10, 80, 30))])).toEqual([]);
  });

  it("catches a result line over board cards, the pot, a plate and a seat's cards", () => {
    const line = item("result-line", ["result"], r(600, 400, 200, 60));
    const found = rules([
      line,
      item("board-card-0", ["card", "board-card"], r(620, 420, 40, 60)),
      item("pot", ["pot"], r(700, 410, 40, 20)),
      item("seat-1-plate", ["seat-plate"], r(790, 440, 100, 40), { seat: 1 }),
      item("seat-2-card-0", ["card", "seat-card"], r(610, 450, 30, 40), { seat: 2 }),
      item("deck", ["deck"], r(640, 395, 50, 50)),
    ]);
    expect(found).toEqual(["result line over board card", "result line over deck", "result line over pot", "result line over seat plate", "result line over hole or revealed card", "seat cards over board"]);
  });

  it("catches an action tag over a card, a plate and another tag", () => {
    const found = rules([
      item("seat-0-action", ["tag"], r(100, 300, 60, 20), { seat: 0 }),
      item("seat-1-action", ["tag"], r(120, 305, 60, 20), { seat: 1 }),
      item("board-card-1", ["card", "board-card"], r(110, 290, 40, 40)),
      item("seat-3-plate", ["seat-plate"], r(90, 310, 100, 30), { seat: 3 }),
    ]);
    expect(found).toEqual(["action tag over card", "action tag over card", "action tag over seat plate", "action tag over seat plate", "action tags overlap"]);
  });

  it("catches a tag or a bet label over the deck", () => {
    const deck = item("deck", ["deck"], r(600, 200, 50, 70));
    expect(rules([deck, item("seat-2-action", ["tag"], r(640, 220, 60, 20), { seat: 2 })])).toEqual(["action tag over deck"]);
    expect(rules([deck, item("seat-2-bet", ["bet"], r(640, 220, 60, 20), { seat: 2 })])).toEqual(["bet amount over deck"]);
    expect(rules([deck, item("seat-2-bet", ["bet"], r(660, 220, 60, 20), { seat: 2 })])).toEqual([]);
  });

  it("catches the pot, its chip pile or its split line over a board card, a tag, a bet, a plate, a seat's cards or the deck", () => {
    for (const id of ["pot", "pot-pile", "pot-split", "pot-chips"]) {
      const found = rules([
        item(id, ["pot"], r(600, 300, 200, 40)),
        item("board-card-0", ["card", "board-card"], r(600, 330, 40, 60)),
        item("seat-1-action", ["tag"], r(650, 330, 30, 20), { seat: 1 }),
        item("seat-1-bet", ["bet"], r(690, 330, 20, 20), { seat: 1 }),
        item("seat-1-plate", ["seat-plate"], r(720, 330, 20, 20), { seat: 1 }),
        item("seat-1-card-0", ["card", "seat-card"], r(745, 330, 20, 30), { seat: 1 }),
        item("deck", ["deck"], r(770, 330, 25, 35)),
      ]);
      expect(found).toEqual(["pot over board card", "pot over action tag", "pot over bet amount", "pot over seat plate", "pot over hole or revealed card", "pot over deck"]);
    }
  });

  it("catches a winning card whose 8 px lift puts it over the pot's split line", () => {
    const split = item("pot-split", ["pot"], r(600, 300, 200, 18));
    expect(rules([split, item("board-card-0", ["card", "board-card"], r(620, 320, 40, 56))])).toEqual([]);
    expect(rules([split, item("board-card-0", ["card", "board-card"], r(620, 312, 40, 56))])).toEqual(["pot over board card"]);
  });

  it("catches the compact log over plates, cards, tags, bets and the band, and the hand log over the action bar and turn line", () => {
    const log = item("compact-log", ["compact-log"], r(0, 100, 300, 200));
    const found = rules([
      log,
      item("seat-0-plate", ["seat-plate"], r(10, 110, 80, 30), { seat: 0 }),
      item("seat-0-card-0", ["card", "seat-card"], r(10, 150, 30, 40), { seat: 0 }),
      item("seat-0-action", ["tag"], r(10, 200, 30, 20), { seat: 0 }),
      item("seat-0-bet", ["bet"], r(10, 230, 30, 20), { seat: 0 }),
      item("action-band", ["band"], r(0, 250, 1440, 100)),
      item("action-log", ["hand-log"], r(1000, 600, 300, 200)),
      item("action-bar", ["action-bar"], r(1100, 700, 300, 60)),
      item("turn-indicator", ["turn-line"], r(1050, 650, 300, 30)),
    ]);
    expect(found).toEqual([
      "compact log over seat plate", "compact log over card", "compact log over bet tag", "compact log over bet amount", "compact log over action band",
      "hand log over action bar", "hand log over turn line",
    ]);
  });

  it("catches cards of one seat over another seat's plate or cards and the board, but not over its own seat", () => {
    const own = item("seat-1-card-0", ["card", "seat-card"], r(100, 100, 40, 60), { seat: 1 });
    expect(rules([own, item("seat-1-plate", ["seat-plate"], r(100, 120, 80, 30), { seat: 1 })])).toEqual([]);
    expect(rules([own, item("seat-2-plate", ["seat-plate"], r(100, 120, 80, 30), { seat: 2 })])).toEqual(["cards of one seat over another seat's plate"]);
    expect(rules([own, item("seat-2-card-1", ["card", "seat-card"], r(110, 110, 40, 60), { seat: 2 })])).toEqual(["cards of one seat over another seat's cards"]);
    expect(rules([own, item("board-card-0", ["card", "board-card"], r(110, 110, 40, 60))])).toEqual(["seat cards over board"]);
  });

  it("catches action bar buttons over each other", () => {
    expect(rules([item("act-fold", ["action-button"], r(100, 700, 100, 40)), item("act-call", ["action-button"], r(150, 700, 100, 40))])).toEqual(["action bar buttons overlap"]);
    expect(rules([item("act-fold", ["action-button"], r(100, 700, 100, 40)), item("act-call", ["action-button"], r(210, 700, 100, 40))])).toEqual([]);
  });

  it("catches a squeezed card, cut text, and items outside the stage or the viewport", () => {
    const bad = layoutProblemsOf(
      [
        item("board-card-0", ["card", "board-card"], r(100, 100, 40, 60), { offset: { w: 30, h: 60 } }),
        item("seat-0-plate", ["seat-plate"], r(100, 200, 100, 30), { seat: 0, scroll: { scrollWidth: 140, clientWidth: 100 } }),
        item("pot", ["pot"], r(100, 20, 40, 20)),
        item("lobby-balance", ["lobby", "top-control"], r(1400, 10, 80, 30)),
      ],
      STAGE, VIEW, "t",
    );
    expect(bad.map((p) => `${p.rule}|${p.a}`)).toEqual(["card aspect outside 0.6-0.8|board-card-0", "text is cut|seat-0-plate", "outside the stage|pot", "outside the viewport|lobby-balance"]);
  });

  it("rounds the rectangles of a problem to integers", () => {
    const [p] = layoutProblemsOf([item("act-fold", ["action-button"], r(100.4, 700.6, 100, 40)), item("act-call", ["action-button"], r(150.2, 700, 100, 40))], STAGE, VIEW, "flop");
    expect(p?.rectA).toEqual({ x: 100, y: 701, w: 100, h: 40 });
    expect(p?.moment).toBe("flop");
  });
});

// The boxes of a 1440x900 heads-up page on which "Take this seat" made the top seat's plate taller than its spot was tuned for.
describe("a taller top-seat plate", () => {
  it("is caught when the action tag under it reaches the pot label, above the pot amount", () => {
    const found = rules([item("seat-0-action", ["tag"], r(504, 232, 92, 18), { seat: 0 }), item("pot-label", ["pot-label"], r(537, 246, 26, 14)), item("pot", ["pot"], r(530, 262, 40, 24))]);
    expect(found).toEqual(["action tag over pot label"]);
  });

  it("is caught when it covers the dealer chip", () => {
    const found = rules([item("seat-0-plate", ["seat-plate"], r(495, 141, 111, 87), { seat: 0 }), item("dealer-chip", ["dealer"], r(494, 129, 20, 20))]);
    expect(found).toEqual(["seat plate over dealer chip"]);
  });
});

describe("layout readings", () => {
  const raw = (id: string, groups: string[], rect: Rect, extra: Partial<RawItem> = {}): RawItem => ({ id, groups, rect, hidden: false, opacity: 1, animating: false, ...extra });

  it("leaves out an element with a running transform animation, so a card mid-flip is read again later", () => {
    const reading: PageReading = {
      viewport: VIEW, stage: STAGE,
      items: [raw("act-fold", ["action-button"], r(100, 700, 100, 40)), raw("act-call", ["action-button"], r(150, 700, 100, 40), { animating: true })],
    };
    expect(problemsOfReading(reading, "m", "player0")).toEqual([]);
    expect(animatingCount(reading)).toBe(1);
  });

  it("leaves out hidden and transparent elements and prefixes the page name", () => {
    const reading: PageReading = {
      viewport: VIEW, stage: STAGE,
      items: [
        raw("act-fold", ["action-button"], r(100, 700, 100, 40)),
        raw("act-call", ["action-button"], r(150, 700, 100, 40)),
        raw("act-raise", ["action-button"], r(150, 700, 100, 40), { hidden: true }),
        raw("act-check", ["action-button"], r(150, 700, 100, 40), { opacity: 0.01 }),
      ],
    };
    const found = problemsOfReading(reading, "hero-turn", "player0");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ rule: "action bar buttons overlap", a: "player0:act-fold", b: "player0:act-call", moment: "hero-turn" });
  });
});

describe("layout report", () => {
  const p = (a: string): ReturnType<typeof layoutProblemsOf>[number] => ({ rule: "x", a, b: "b", rectA: r(0, 0, 1, 1), rectB: r(0, 0, 1, 1), moment: "m" });

  it("keeps the first problem of each (rule, a, b)", () => {
    const first = [p("a1")];
    expect(dedupeProblems(first, [p("a1"), p("a2"), p("a2")]).map((x) => x.a)).toEqual(["a2"]);
  });

  it("prints the count, at most 40 lines, and a line for the rest", () => {
    const many = Array.from({ length: 45 }, (_, i) => p(`a${i}`));
    const lines = layoutReport(many);
    expect(lines[0]).toBe("Layout: 45 problems");
    expect(lines).toHaveLength(1 + 40 + 1);
    expect(lines[41]).toContain("5 more");
    expect(layoutReport([])).toEqual(["Layout: 0 problems"]);
    expect(layoutReport([p("a")])[0]).toBe("Layout: 1 problem");
  });

  it("fails a run when there is any problem", () => {
    expect(layoutFails(0)).toBe(false);
    expect(layoutFails(1)).toBe(true);
  });
});

describe("film layout wiring", () => {
  it("checks the first and the last frame of a burst", () => {
    expect(isEdgeFrame(0, 250, 6_000)).toBe(true);
    expect(isEdgeFrame(5, 3_000, 6_000)).toBe(false);
    expect(isEdgeFrame(23, 6_100, 6_000)).toBe(true);
  });

  it("closes the drawer only when it is open and the runner opened it", () => {
    expect(drawerNeedsClosing("true", true)).toBe(true);
    expect(drawerNeedsClosing("true", false)).toBe(false);
    expect(drawerNeedsClosing("false", true)).toBe(false);
    expect(drawerNeedsClosing(null, true)).toBe(false);
  });
});
