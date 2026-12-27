import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import type { Locator, Page } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { ensureDrawerOpen } from "../../src/table/browser/drawer.js";
import { Film, frameName, pagesFor, type FilmPage } from "../../src/table/browser/film.js";
import { checkLayout, isPhoneWindow, phoneCount,problemsOfReading, sidewaysOut, type PageReading, type PhoneControl, type PhoneReading } from "../../src/table/browser/layoutCheck.js";
import { describeProblem, type Rect } from "../../src/table/browser/layoutGeometry.js";
import { markPhone, press, TapProof } from "../../src/table/browser/phone.js";
import type { Player } from "../../src/table/browser/player.js";

const VIEW: Rect = { x: 0, y: 0, w: 390, h: 844 };
const STAGE: Rect = { x: 0, y: 110, w: 390, h: 500 };
const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const control = (id: string, rect: Rect, extra: Partial<PhoneControl> = {}): PhoneControl => ({ id, rect, hit: rect, inBand: false, hidden: false, opacity: 1, animating: false, ...extra });

function reading(phone: Partial<PhoneReading>): PageReading {
  return { viewport: VIEW, stage: STAGE, items: [], phone: { scrollWidth: 390, clientWidth: 390, controls: [], texts: [], band: [], containers: [], ...phone } };
}
const found = (phone: Partial<PhoneReading>): string[] => problemsOfReading(reading(phone), "flop", "phone-spectator").map((p) => `${p.rule}|${p.a}`);

describe("which windows are phones", () => {
  it("takes a narrow window and a low one on its side, not a desktop or a tablet", () => {
    expect([[390, 844], [480, 900], [844, 390], [667, 375], [956, 440], [999, 500]].map(([w, h]) => isPhoneWindow(w as number, h as number))).toEqual([true, true, true, true, true, true]);
    expect([[481, 844], [844, 501], [1000, 390], [1280, 1100]].map(([w, h]) => isPhoneWindow(w as number, h as number))).toEqual([false, false, false, false]);
  });

  it("applies the phone rules to a phone on its side", () => {
    const page = { ...reading({ texts: [{ id: "seat-1-stack", px: 9, animating: false }] }), viewport: r(0, 0, 844, 390) };
    expect(problemsOfReading(page, "flop", "phone-spectator-landscape").map((p) => p.rule)).toEqual(["phone: text under 11 px"]);
    expect(problemsOfReading({ ...page, viewport: r(0, 0, 1280, 390) }, "flop", "spectator")).toEqual([]);
  });
});

describe("phone rules", () => {
  it("finds nothing on a page that keeps them, and has no phone rules at a desktop size", () => {
    expect(found({ controls: [control("act-fold", r(12, 700, 116, 64), { inBand: true })], texts: [{ id: "seat-1-stack", px: 13, animating: false }], band: [{ id: "action-band", rect: r(0, 610, 390, 234) }] })).toEqual([]);
    expect(problemsOfReading({ viewport: VIEW, stage: STAGE, items: [], phone: null }, "flop", "player0")).toEqual([]);
  });

  it("allows 1 px of horizontal overflow and no more", () => {
    expect(found({ scrollWidth: 391 })).toEqual([]);
    expect(found({ scrollWidth: 392 })).toEqual(["phone: the page scrolls sideways|phone-spectator:document"]);
  });

  it("wants the table's containers, seats and controls within the screen's sides, though the page does not scroll", () => {
    const rule = (id: string): string => `phone: off the side of the screen|phone-spectator:${id}`;
    expect(found({ containers: [{ id: "table-view", rect: r(0, 80, 390, 500) }, { id: "stage", rect: r(-1, 80, 391, 500) }] })).toEqual([]);
    expect(found({ containers: [{ id: "action-band", rect: r(0, 610, 1304, 200) }] })).toEqual([rule("action-band")]);
    expect(found({ controls: [control("sit-button", r(900, 300, 80, 44))] })).toEqual([rule("sit-button")]);
    const seat = { id: "seat-4-plate", groups: ["seat-plate"], rect: r(1317, 300, 80, 60), hidden: false, opacity: 1, animating: false };
    expect(problemsOfReading({ ...reading({}), items: [seat] }, "flop", "phone-spectator").map((p) => `${p.rule}|${p.a}`)).toEqual([rule("seat-4-plate")]);
    expect(sidewaysOut(r(-20, 0, 100, 10), VIEW)).toBe(20);
  });

  it("wants a 44 by 44 hit area; a small drawn button passes with a larger ::after area", () => {
    const drawn = r(100, 10, 60, 36);
    expect(found({ controls: [control("leave-table", drawn)] })).toEqual(["phone: hit area under 44x44|phone-spectator:leave-table"]);
    expect(found({ controls: [control("leave-table", drawn, { hit: r(99, 6, 62, 44) })] })).toEqual([]);
    expect(found({ controls: [control("menu", r(10, 10, 43.6, 44))] })).toEqual([]);
    expect(found({ controls: [control("menu", r(10, 10, 40, 44))] })).toHaveLength(1);
  });

  it("does not judge a control nobody can see, or one that is moving", () => {
    const small = r(100, 10, 20, 20);
    expect(found({ controls: [control("a", small, { hidden: true }), control("b", small, { opacity: 0 }), control("c", r(10, 900, 20, 20)), control("d", small, { animating: true }), control("e", r(0, 0, 0, 0))] })).toEqual([]);
  });

  it("wants text of at least 11 px after the stage's scale", () => {
    expect(found({ texts: [{ id: "seat-1-plate.name", px: 11, animating: false }, { id: "x", px: 10.97, animating: false }] })).toEqual([]);
    const [p] = problemsOfReading(reading({ texts: [{ id: "seat-1-plate.name", px: 9.82, animating: false }] }), "flop", "phone-spectator");
    expect(p?.rule).toBe("phone: text under 11 px");
    expect(describeProblem(p!)).toContain("9.8 px");
  });

  it("wants every action control fully on screen, also one that is wholly below the fold", () => {
    const rule = "phone: action control not fully on screen|phone-spectator:act-call";
    expect(found({ controls: [control("act-call", r(140, 800, 116, 64), { inBand: true })] })).toEqual([rule]);
    expect(found({ controls: [control("act-call", r(140, 900, 116, 64), { inBand: true })] })).toEqual([rule]);
    expect(found({ controls: [control("act-call", r(140, 780, 116, 64), { inBand: true })] })).toEqual([]);
  });

  it("wants nothing of the action area over the stage", () => {
    expect(found({ band: [{ id: "action-band", rect: r(0, 609, 390, 235) }] })).toEqual([]);
    expect(found({ band: [{ id: "action-band", rect: r(0, 610, 390, 234) }, { id: "action-log", rect: r(0, 500, 280, 100) }] })).toEqual(["phone: action area over the stage|phone-spectator:action-log"]);
  });

  it("counts the moving phone parts, so the page is read again when they have settled", () => {
    expect(phoneCount(reading({ controls: [control("a", r(0, 0, 50, 50), { animating: true })], texts: [{ id: "t", px: 9, animating: true }] }))).toBe(2);
  });
});

describe("a phone page is tapped, every other page is clicked", () => {
  const fake = (): { page: Page; locator: Locator; calls: string[] } => {
    const calls: string[] = [];
    const page = {} as Page;
    const locator = { page: () => page, tap: async () => void calls.push("tap"), click: async () => void calls.push("click") } as unknown as Locator;
    return { page, locator, calls };
  };

  it("chooses by the page", async () => {
    const wide = fake();
    await press(wide.page, wide.locator);
    const phone = fake();
    markPhone(phone.page);
    await press(phone.page, phone.locator);
    expect([wide.calls, phone.calls]).toEqual([["click"], ["tap"]]);
  });

  it("shows the Cashier tab when the phone's menu opened the drawer on the tab it was left on", async () => {
    const s = { open: false, tab: "receipt" };
    const page = {
      locator: (selector: string) => {
        const id = /data-testid="([^"]+)"/.exec(selector)?.[1] ?? "";
        const go = async (): Promise<void> => {
          if (id === "toggle-drawer") s.open = !s.open;
          else s.tab = id.replace("drawer-tab-", "");
        };
        const at = {
          first: () => at, click: go, tap: go,
          getAttribute: async (name: string) => (name === "aria-selected" ? String(id === `drawer-tab-${s.tab}`) : String(s.open)),
        };
        return at;
      },
    } as unknown as Page;
    await ensureDrawerOpen(page);
    expect(s).toEqual({ open: true, tab: "cashier" });
    await ensureDrawerOpen(page);
    expect(s).toEqual({ open: true, tab: "cashier" });
  });
});

describe("the proof that a phone control takes a tap", () => {
  it("is done after one tap, and a problem only after three failed tries", async () => {
    const good = new TapProof("act-preset-0");
    expect(await good.attempt(async () => undefined, async () => true)).toBe(true);
    expect([good.wanted, good.failed]).toEqual([false, false]);
    const bad = new TapProof("act-preset-0");
    for (let i = 0; i < 3; i++) await bad.attempt(() => Promise.reject(new Error("covered")), async () => true);
    expect([bad.wanted, bad.failed]).toEqual([false, true]);
  });

  it("does not count a try whose control left the page meanwhile (the turn moved on)", async () => {
    const proof = new TapProof("pre-checkfold");
    for (let i = 0; i < 5; i++) await proof.attempt(() => Promise.reject(new Error("gone")), async () => false);
    expect([proof.wanted, proof.failed]).toEqual([true, false]);
  });
});

describe("which pages a moment measures", () => {
  const page = (name: string, phone: boolean): FilmPage => ({ name, page: {} as Page, phone });
  const pages = [page("player0", false), page("spectator", false), page("phone-spectator", true), page("phone-player1", true)];

  it("measures the phones at the hand's moments with the other pages, not while a phone player is still at the cashier", () => {
    for (const m of ["hole", "flop", "turn", "river", "result", "hero-turn"]) expect(pagesFor(m, pages)).toEqual(pages);
    for (const m of ["key-prompt", "username-step", "sitting", "cashier-confirm", "cashier-wait"]) expect(pagesFor(m, pages).map((p) => p.name)).toEqual(["player0", "spectator"]);
  });

  it("starts a phone page's frame files with phone-", () => {
    expect(frameName(42, "phone-spectator", "flop")).toBe("phone-0042-spectator-flop.jpg");
    expect(frameName(7, "phone-player1", "hero-turn")).toBe("phone-0007-player1-hero-turn.jpg");
  });
});

describe("the code that reads the page", () => {
  it("is valid JavaScript: a page error there is swallowed, so the check would find nothing and pass", async () => {
    let code = "";
    await checkLayout({ evaluate: async (js: string) => ((code = js), reading({})) } as unknown as Page, "flop", "player0");
    expect(() => new Script(code)).not.toThrow();
  });

  it("does not judge a phone page whose drawer covers the table", async () => {
    let measured = 0;
    const page = (sheetOpen: boolean): Page => ({ evaluate: async () => reading({ scrollWidth: 500, sheetOpen }) }) as unknown as Page;
    expect(await checkLayout(page(true), "flop", "phone-spectator", () => (measured += 1))).toEqual([]);
    expect(measured).toBe(0);
    expect(await checkLayout(page(false), "flop", "phone-spectator", () => (measured += 1))).toHaveLength(1);
    expect(measured).toBe(1);
  });

  it("still judges the drawer's own parts and the vote notice while the sheet is open", async () => {
    const item = (id: string, group: string, y: number) => ({ id, groups: [group], rect: r(0, y, 100, 40), hidden: false, opacity: 1, animating: false });
    const items = [item("drawer-close", "drawer-control", 300), item("drawer-strip", "drawer-strip", 320), item("seat-1-plate", "seat-plate", 500), item("board-card-0", "card", 500)];
    const page = { evaluate: async () => ({ ...reading({ sheetOpen: true }), items }) } as unknown as Page;
    expect((await checkLayout(page, "flop", "phone")).map((p) => p.rule)).toEqual(["drawer strip over drawer controls"]);
  });
});

describe("the film's phone pass", () => {
  /** A page whose layout reads `layout` and whose snapshot shows hand 7; every control is there and takes a tap unless `refuses`. */
  const fakePage = (layout: PageReading, refuses = false): { page: Page; taps: string[] } => {
    const taps: string[] = [];
    const target = (id: string) => ({
      count: async () => 1, isEnabled: async () => true, getAttribute: async () => "true",
      tap: async () => {
        if (refuses) throw new Error("covered");
        taps.push(id);
      },
    });
    const snap = { hand: "7", cards: [], resultHand: null };
    const page = { url: () => "http://x/table/1", evaluate: async (js: string) => (js.includes("scrollWidth: document.documentElement") ? layout : snap), getByTestId: target, locator: target };
    return { page: page as unknown as Page, taps };
  };
  const desktop = (): Page => fakePage({ viewport: VIEW, stage: STAGE, items: [], phone: null }).page;

  async function run(phone: { page: Page }, turns: number): Promise<{ problems: string[]; lines: string[]; file: unknown[] }> {
    markPhone(phone.page);
    const root = mkdtempSync(join(tmpdir(), "phone-film-"));
    const lines: string[] = [];
    try {
      const film = new Film("fork", "s", desktop(), desktop(), (l) => lines.push(l), root, false, [{ name: "phone-player1", page: phone.page }]);
      film.start();
      await new Promise((resolve) => setTimeout(resolve, 50));
      for (let i = 0; i < turns; i++) await film.phoneTurn({ index: 1, page: phone.page } as Player);
      await film.stop();
      return { problems: film.layoutProblems.map((p) => `${p.rule}|${p.a}`), lines, file: JSON.parse(readFileSync(film.layoutFile, "utf8")) as unknown[] };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  it("taps a preset, the slider and a pre-action once in the run", async () => {
    const phone = fakePage(reading({}));
    const out = await run(phone, 3);
    expect([...phone.taps].sort()).toEqual([".tp-slider input", "act-preset-0", "pre-checkfold", "pre-checkfold"]);
    expect(out.problems).toEqual([]);
    expect(out.lines).toContain("Phone player: 3 turns measured; act-preset-0 tapped, raise slider tapped, pre-checkfold tapped");
  });

  it("counts a phone problem of the hero's turn once, in the same list and file as the others", async () => {
    const out = await run(fakePage(reading({ scrollWidth: 500 })), 2);
    expect(out.problems).toEqual(["phone: the page scrolls sideways|phone-player1:document"]);
    expect(out.file).toHaveLength(1);
    expect(out.lines).toContain("Layout: 1 problem");
  });

  it("fails controls that refuse their taps, and a phone page that was never there to judge", async () => {
    const refused = await run(fakePage(reading({}), true), 3);
    expect(refused.problems).toEqual(expect.arrayContaining(["phone: the control does not take a tap|act-preset-0", "phone: the control does not take a tap|raise slider"]));
    const blank = await run(fakePage({ viewport: VIEW, stage: null, items: [], phone: null }), 0);
    expect(blank.problems).toEqual(["phone: the page was never measured|phone-player1"]);
  });
});
