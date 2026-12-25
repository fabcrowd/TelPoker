import { expect, test, type Page } from "@playwright/test";
import { lobbyTable } from "../src/lib/lobby/fixtures";
import { createProfile, freshName, signIn } from "./account";

// The brand guide (docs/design/brand/README.md), measured in a browser. src/brandRoles.test.ts reads the style files;
// this file sees what only a drawn page shows: how many brass buttons a screen has, and the computed ink, ring and type.
const BRASS = "rgb(233, 180, 76)"; // --brass-500
const RING = "rgb(246, 212, 138)"; // --brass-300
const TEXT = "rgb(242, 245, 247)"; // --text
const PAGES = ["/", "/login", "/leaderboard", "/learn", "/help", "/about", "/terms"];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const INLAY_PX = 2;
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

test.describe("brass is one button a screen", () => {
  // The one filled brass button of each page, by its words. A page listed with none has no main action of its own.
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

  test("a visitor's home page with tables: the landing's action, then the lobby's, a screen apart", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: TABLES } }));
    await settle(page, "/");
    await expect(page.getByTestId("lobby-row-2")).toBeVisible();
    const filled = await page.evaluate(filledWith, BRASS);
    expect(filled.map((button) => button.name)).toEqual(["Take a seat", "Open table"]);
    expect(filled.filter((button) => button.top < DESKTOP.height).length, JSON.stringify(filled)).toBe(1);
  });

  test("signed in, a lobby with tables: Open table is the one, and the chosen row carries the inlay", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signIn(page);
    await createProfile(page, freshName());
    await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: TABLES } }));
    await settle(page, "/");
    await expect(page.getByTestId("lobby-row-2")).toBeVisible();
    expect((await page.evaluate(filledWith, BRASS)).map((button) => button.name)).toEqual(["Open table"]);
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
    test(`is one ink with no effect on it, ${name}`, async ({ page }) => {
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
      expect(logo.fills).toEqual([TEXT, TEXT]);
      // The horizontal lockup is never under 20 px high; a phone shows the mark alone, which may go down to 16 px.
      expect(logo.markPx).toBeGreaterThanOrEqual(logo.wordText === null ? 16 : LOCKUP_MIN_PX);
      if (logo.wordText !== null) {
        expect(logo.wordText).toBe("TelcoinPoker");
        expect(logo.wordInk).toBe(TEXT);
      }
      for (const effect of logo.effects) expect(effect).toBe("none none none none 1 none");
    });
  }
});

test("the current page carries the brass inlay, and nothing else in the header is brass", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await settle(page, "/leaderboard");
  const inlay = await page.locator("header nav a[aria-current]").evaluate((link) => {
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
