import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { lobbyTable } from "../src/lib/lobby/fixtures";
import { createProfile, freshName, signIn } from "./account";

// The brand guide (docs/design/brand/README.md), measured in a browser. src/brandRoles.test.ts reads the style files;
// this file sees what only a drawn page shows: how many brass buttons a screen has, and the computed ink, ring and type.
const BRASS = "rgb(233, 180, 76)"; // --brass-500
const BRASS_HOVER = "rgb(239, 194, 102)"; // --brass-400
const QUIET = "rgb(61, 44, 34)"; // --wood-600
const QUIET_HOVER = "rgb(77, 56, 43)"; // --wood-500
const RING = "rgb(246, 212, 138)"; // --brass-300
const TEXT = "rgb(243, 234, 215)"; // --text
const PAGES = ["/", "/login", "/leaderboard", "/learn", "/help", "/about", "/terms"];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const INLAY_PX = 2;
const ACTIONS_MARGIN_PX = 24;
const LANDING_ACTION_NAMES = ["Take a seat", "Try a practice hand"];
const TAP_MIN_PX = 44;
const LOCKUP_MIN_PX = 20;
const TAB_STOPS = 14;
const TABLES = [lobbyTable(1, 0, { houseBots: 2, botsMax: 5 }), lobbyTable(2, 3, { botsMax: 0 }), lobbyTable(3, 0, { botsMax: 0 })];

interface Filled {
  name: string;
  top: number;
}

/** Runs in the page: the links and buttons a reader can see that are filled with brass, with their distance from the top of the page. */
function filledWith(brass: string): Filled[] {
  return [...document.querySelectorAll("a, button, input[type=submit], [role=button]")]
    .filter((el) => {
      const box = el.getBoundingClientRect();
      return el.checkVisibility({ visibilityProperty: true }) && box.width > 1 && box.height > 1 && getComputedStyle(el).backgroundColor === brass;
    })
    .map((el) => ({ name: (el.textContent ?? "").trim().slice(0, 40), top: Math.round(el.getBoundingClientRect().top + window.scrollY) }));
}

async function settle(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
}

/** Waits until the hovered action shows its hover color and the others their at-rest color. The button's background transition is 90 ms, so a screenshot taken at once catches the fade. */
async function waitForActionColors(page: Page, hovered: { name: string; color: string } | null, rest: Record<string, string>): Promise<void> {
  for (const name of LANDING_ACTION_NAMES) {
    const want = name === hovered?.name ? hovered.color : rest[name]!;
    await expect(page.getByTestId("landing").getByRole("link", { name, exact: true })).toHaveCSS("background-color", want);
  }
}

/** Saves the actions row with ACTIONS_MARGIN_PX of margin on each side. The clip is in page coordinates, so a scrolled or long page still captures the row. */
async function snapActionsRow(page: Page, testInfo: TestInfo, row: Locator, file: string): Promise<string> {
  const box = await row.boundingBox();
  expect(box, file).not.toBeNull();
  const scrollY = await page.evaluate(() => window.scrollY);
  const path = testInfo.outputPath(file);
  await page.screenshot({
    path,
    fullPage: true,
    clip: { x: Math.max(0, box!.x - ACTIONS_MARGIN_PX), y: Math.max(0, box!.y + scrollY - ACTIONS_MARGIN_PX), width: box!.width + 2 * ACTIONS_MARGIN_PX, height: box!.height + 2 * ACTIONS_MARGIN_PX },
  });
  return path;
}

// The dark brass is the rim of panels and controls (--line-strong), so only the bright brass is counted below.
test.describe("brass is one button a screen", () => {
  // The one filled brass button of each page, by its words. A page listed with none has no main action of its own.
  // The landing on / has one brass action and one quiet one.
  const MAIN_ACTION: Record<string, string[]> = {
    "/": ["Take a seat"],
    "/login": ["Sign in with your wallet"],
    "/leaderboard": [],
    "/learn": ["Try a practice hand"],
    // The "Your setup" panel's button that fixes the first problem; this browser has no wallet.
    "/help": ["Get MetaMask"],
    "/about": [],
    "/terms": [],
  };

  for (const path of PAGES) {
    test(`signed out, ${path}`, async ({ page }) => {
      await page.setViewportSize(DESKTOP);
      await settle(page, path);
      const filled = await page.evaluate(filledWith, BRASS);
      expect(filled.map((button) => button.name)).toEqual(MAIN_ACTION[path]);
      expect(filled.filter((button) => button.top < DESKTOP.height).length, JSON.stringify(filled)).toBeLessThanOrEqual(1);
    });
  }

  test("the landing's two actions: only Take a seat is brass, and pointing at or pressing a quiet one does not fill it", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    // No color transition, so that a fill that should not be there cannot hide behind the fade.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await settle(page, "/");
    const [seat, ...quiet] = LANDING_ACTION_NAMES as [string, ...string[]];
    const names = [seat, ...quiet];
    const link = (name: string) => page.getByTestId("landing").getByRole("link", { name, exact: true });
    const brass = async () => (await page.evaluate(filledWith, BRASS)).map((button) => button.name);

    await expect.poll(brass, "at rest").toEqual([seat]);
    for (const name of quiet) {
      await link(name).hover();
      await expect(link(name), `${name}: hover`).toHaveCSS("background-color", QUIET_HOVER);
      await expect.poll(brass, `${name}: hover`).toEqual([seat]);
    }
    await link(seat).hover();
    await expect(link(seat), `${seat}: hover`).toHaveCSS("background-color", BRASS_HOVER);

    // Pressed and keyboard focus are forced one at a time, so that the pointer's hover cannot stand in for them.
    await page.mouse.move(0, 0);
    await expect.poll(brass).toEqual([seat]);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: "[data-testid=landing] a.btn" });
    expect(nodeIds).toHaveLength(names.length);
    for (const [i, nodeId] of nodeIds.entries()) {
      for (const state of ["active", "focus-visible"]) {
        await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [state] });
        await expect.poll(brass, `${names[i]}: ${state}`).toEqual([seat]);
        await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
        await expect.poll(brass).toEqual([seat]);
      }
    }
  });

  test("the landing's actions row: at rest, and with the first and second action hovered", async ({ page }, testInfo) => {
    await page.setViewportSize(DESKTOP);
    await settle(page, "/");
    const link = (name: string) => page.getByTestId("landing").getByRole("link", { name, exact: true });
    const row = link(LANDING_ACTION_NAMES[0]!).locator("xpath=..");

    await page.mouse.move(0, 0);
    const rest: Record<string, string> = {};
    for (const name of LANDING_ACTION_NAMES) rest[name] = await link(name).evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(LANDING_ACTION_NAMES.map((name) => rest[name])).toEqual([BRASS, QUIET]);
    await waitForActionColors(page, null, rest);
    await snapActionsRow(page, testInfo, row, "actions-rest.png");

    await link(LANDING_ACTION_NAMES[0]!).hover();
    await waitForActionColors(page, { name: LANDING_ACTION_NAMES[0]!, color: BRASS_HOVER }, rest);
    await snapActionsRow(page, testInfo, row, "actions-hover-1.png");

    await link(LANDING_ACTION_NAMES[1]!).hover();
    await waitForActionColors(page, { name: LANDING_ACTION_NAMES[1]!, color: QUIET_HOVER }, rest);
    await snapActionsRow(page, testInfo, row, "actions-hover-2.png");
  });

  for (const { width, height } of [{ width: 390, height: 844 }, { width: 360, height: 740 }]) {
    test(`the landing's actions at ${width} px: no sideways scroll, each at least ${TAP_MIN_PX} px high, and a rest screenshot`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height });
      await settle(page, "/");
      const link = (name: string) => page.getByTestId("landing").getByRole("link", { name, exact: true });

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${width} px: sideways scroll`).toBeLessThanOrEqual(0);
      for (const name of LANDING_ACTION_NAMES) {
        const box = await link(name).boundingBox();
        expect(box?.height ?? 0, `${width} px: ${name}`).toBeGreaterThanOrEqual(TAP_MIN_PX);
      }

      await page.mouse.move(0, 0);
      await snapActionsRow(page, testInfo, link(LANDING_ACTION_NAMES[0]!).locator("xpath=.."), `actions-rest-${width}.png`);
    });
  }

  test("a visitor's home page with tables: the first screen has only Take a seat in brass, and the lobby's action is below it", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: TABLES } }));
    await settle(page, "/");
    await expect(page.getByTestId("lobby-row-2")).toBeVisible();
    const filled = await page.evaluate(filledWith, BRASS);
    expect(filled.map((button) => button.name)).toEqual(["Take a seat", "Open table"]);
    expect(filled.filter((button) => button.top < DESKTOP.height).map((button) => button.name), JSON.stringify(filled)).toEqual(["Take a seat"]);
  });

  test("signed in, a lobby with tables: Take a seat above and Open table below, and the chosen row carries the inlay", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page);
    await createProfile(page, freshName());
    await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: TABLES } }));
    await settle(page, "/");
    await expect(page.getByTestId("lobby-row-2")).toBeVisible();
    expect((await page.evaluate(filledWith, BRASS)).map((button) => button.name)).toEqual(["Take a seat", "Open table"]);
    // The rows' own buttons are there, and quiet.
    await expect(page.getByRole("link", { name: /^Sit at / })).toHaveCount(TABLES.length);

    await page.getByTestId("lobby-row-2").getByRole("button").first().click();
    const rows = await page.locator("[data-testid^='lobby-row-']").evaluateAll((items) => items.map((row) => ({ on: row.getAttribute("data-selected"), inlay: getComputedStyle(row).boxShadow })));
    expect(rows.filter((row) => row.on === "true")).toHaveLength(1);
    for (const row of rows) expect(row.inlay.includes("233, 180, 76"), JSON.stringify(row)).toBe(row.on === "true");

    await settle(page, "/leaderboard");
    expect(await page.evaluate(filledWith, BRASS)).toEqual([]);
  });
});

test.describe("the logo in the header", () => {
  for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]] as const) {
    test(`is a brass mark beside the name in the text's ink, with no effect on it, ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await settle(page, "/leaderboard");
      const logo = await page.locator("header a[href='/']").first().evaluate((link) => {
        const svg = link.querySelector("svg")!;
        const word = link.querySelector("span span");
        const shown = (el: Element | null): el is Element => el !== null && el.checkVisibility({ visibilityProperty: true });
        const parts = [link, svg, ...svg.querySelectorAll("path"), ...(shown(word) ? [word] : [])];
        return {
          markPx: svg.getBoundingClientRect().height,
          fills: [...svg.querySelectorAll("path")].map((path) => getComputedStyle(path).fill),
          wordInk: shown(word) ? getComputedStyle(word).color : null,
          wordText: shown(word) ? word.textContent : null,
          effects: parts.map((el) => {
            const style = getComputedStyle(el);
            return [style.filter, style.boxShadow, style.textShadow, style.backgroundImage, style.opacity, style.rotate].join(" ");
          }),
        };
      });
      expect(logo.fills).toEqual([BRASS, RING]);
      // The horizontal lockup is never under 20 px high, and a phone shows the name too.
      expect(logo.markPx).toBeGreaterThanOrEqual(LOCKUP_MIN_PX);
      expect(logo.wordText).toBe("TelcoinPoker");
      expect(logo.wordInk).toBe(TEXT);
      for (const effect of logo.effects) expect(effect).toBe("none none none none 1 none");
    });
  }
});

test("the current page carries the brass inlay, and nothing else in the header is brass", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await settle(page, "/leaderboard");
  const inlay = await page.locator("header nav > a[aria-current]").evaluate((link) => {
    const after = getComputedStyle(link, "::after");
    return { color: after.backgroundColor, height: after.height, ink: getComputedStyle(link).color };
  });
  expect(inlay).toEqual({ color: BRASS, height: `${INLAY_PX}px`, ink: TEXT });
  expect(await page.locator("header").evaluate((header, brass) => [...header.querySelectorAll("*")].filter((el) => getComputedStyle(el).backgroundColor === brass || getComputedStyle(el).color === brass).length, BRASS)).toBe(0);
});

test("every focus ring on the site's pages is the light brass", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  for (const path of ["/", "/leaderboard", "/help", "/login"]) {
    await settle(page, path);
    const rings: string[] = [];
    for (let stop = 0; stop < TAB_STOPS; stop += 1) {
      await page.keyboard.press("Tab");
      const ring = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const style = getComputedStyle(el);
        const name = `<${el.tagName.toLowerCase()}> "${(el.textContent ?? "").trim().slice(0, 30)}"`;
        return style.outlineStyle === "none" ? null : `${style.outlineColor} ${name}`;
      });
      if (ring !== null) rings.push(ring);
    }
    expect(rings.length, path).toBeGreaterThan(TAB_STOPS / 2);
    expect(rings.filter((ring) => !ring.startsWith(RING)), path).toEqual([]);
  }
});

test.describe("type follows the guide's scale", () => {
  const typeOf = (page: Page, selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const style = getComputedStyle(el);
      return { size: style.fontSize, weight: style.fontWeight, width: style.fontStretch, family: style.fontFamily.split(",")[0]!.replace(/"/g, "").trim() };
    });

  test("on a desktop: Display on a long page, H1 on a screen, Body for copy", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await settle(page, "/about");
    expect(await typeOf(page, "h1")).toEqual({ size: "44px", weight: "800", width: "118%", family: "Archivo Variable" });
    await settle(page, "/leaderboard");
    expect(await typeOf(page, "h1")).toEqual({ size: "30px", weight: "750", width: "112%", family: "Archivo Variable" });
    expect(await typeOf(page, "body")).toMatchObject({ size: "15px", weight: "400", width: "100%", family: "Archivo Variable" });
  });

  test("on a phone: a long page's title and a status page's title are H1, in H1's weight", async ({ page }) => {
    await page.setViewportSize(PHONE);
    for (const path of ["/about", "/terms", "/no-such-page"]) {
      await settle(page, path);
      expect(await typeOf(page, "h1"), path).toMatchObject({ size: "30px", weight: "750", width: "112%" });
    }
  });
});

test.describe("the logo printed on the felt", () => {
  for (const [name, viewport] of [["desktop", DESKTOP], ["phone", PHONE]] as const) {
    test(`is the faint lockup at no less than its minimum size, ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await settle(page, "/practice");
      const print = page.locator(".tp-felt-mark");
      await expect(print).toHaveCount(1);
      const seen = await print.evaluate((el) => {
        const lockup = el.firstElementChild!;
        const style = getComputedStyle(el);
        // The stage is scaled as a whole, so the size on screen is the lockup's own size times that scale.
        const stage = el.closest<HTMLElement>("[style*='scale(']");
        const scale = Number(/scale\(([\d.]+)\)/.exec(stage?.style.transform ?? "")?.[1] ?? 1);
        return {
          text: el.textContent,
          scaled: stage !== null && scale > 0,
          hidden: el.getAttribute("aria-hidden"),
          opacity: Number(style.opacity),
          ink: getComputedStyle(lockup).color,
          onScreenPx: parseFloat(getComputedStyle(lockup).fontSize) * scale,
        };
      });
      expect(seen).toMatchObject({ text: "TelcoinPoker", hidden: "true", ink: TEXT, scaled: true });
      expect(seen.opacity).toBeGreaterThan(0);
      expect(seen.opacity).toBeLessThanOrEqual(0.1);
      expect(seen.onScreenPx).toBeGreaterThanOrEqual(LOCKUP_MIN_PX);
    });
  }
});
