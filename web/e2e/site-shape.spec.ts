import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { lobbyTable } from "../src/lib/lobby/fixtures";
import { LIMIT_PROBE, RENDER_ADDRESS } from "./limit";
import { WEB_ORIGIN } from "./ports";

/** Measures how long and how wordy each page is, so that a redesign can be held to budgets. */

const SEEDED_PROFILE = "/players/river_rat";
const PAGES = ["/", "/help", "/login", "/leaderboard", "/learn", "/about", "/terms", SEEDED_PROFILE];
const SIZES = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
] as const;
type SizeName = (typeof SIZES)[number]["name"];

interface Budget {
  words: number;
  screens: number;
}

const NO_LIMIT: Budget = { words: Number.POSITIVE_INFINITY, screens: Number.POSITIVE_INFINITY };

/*
 * Measured on main, 2026-12-24 (words with every fold closed / with every fold open, screens):
 * /                    desktop: words 829 / 2072, screens 6.3     phone: words 820 / 2063, screens 9.0
 * /login               desktop: words 176 / 176,  screens 1.4     phone: words 181 / 181,  screens 2.1
 * /leaderboard         desktop: words 348 / 348,  screens 2.9     phone: words 420 / 420,  screens 4.5
 * /about               desktop: words 415 / 415,  screens 2.8     phone: words 392 / 392,  screens 3.5
 * /terms               desktop: words 275 / 275,  screens 2.2     phone: words 250 / 250,  screens 2.9
 * /players/river_rat   desktop: words 170 / 170,  screens 1.3     phone: words 170 / 170,  screens 2.5
 * All pages, every fold open: desktop 3456 words, phone 3476.
 *
 * After the streamlining (2026-12-24): / 278 words and 2.3 screens (phone 265, 4.0); /help 209, 2.5 (214, 2.9);
 * /login 56, 1.1 (61, 1.4); /leaderboard 231, 2.9 (303, 4.1); /about 381, 2.8 (358, 3.4); /terms 275, 2.3 (250, 2.9);
 * profile 62, 1.3 (62, 2.2). All pages, every fold open: desktop 2824 words, phone 2845.
 *
 * The budgets are the measured result plus room for about two sentences and a third of a screen, so that a page cannot
 * grow back unnoticed. `/help` is as tall as its 22 question rows of 44 px: one was added on 2026-12-25, which points a first-time visitor to How to play and the practice table, so its phone screens went from 3.0 to 3.1. `/terms` is a tenth of a screen taller than it was because the footer now has link columns. A budget is
 * raised only with a reason written here. `/learn` (added 2026-12-25) is the one long page on purpose: it teaches a whole
 * game to a person who has never played, with a drawing for each step. Measured 839 words, 4.3 screens (phone 7.0); its
 * budget is that plus the same room as the others.
 *
 * Screens raised on 2026-12-26: by the owner's decision a bottom tab bar on phones replaced the hidden menu, and its room
 * is reserved under the footer (56 px); the footer also has one more link, to /how-a-hand-is-checked (a row of 28 px,
 * 44 px on a phone). /how-a-hand-is-checked is not measured here: it is the one page that holds the full account of what
 * the operator can do, and a budget must not press that to be shorter. `/about` on a phone is 3.7: besides those two it gained one sentence saying where the operator can choose the deck, which wraps to a second line.
 */
/** A page or size that is not listed has no limit. */
const BUDGETS: Partial<Record<string, Record<SizeName, Budget>>> = {
  "/": { desktop: { words: 310, screens: 2.6 }, phone: { words: 295, screens: 4.4 } },
  "/help": { desktop: { words: 235, screens: 2.6 }, phone: { words: 240, screens: 3.2 } },
  "/login": { desktop: { words: 80, screens: 1.4 }, phone: { words: 85, screens: 1.7 } },
  "/leaderboard": { desktop: { words: 250, screens: 3 }, phone: { words: 310, screens: 4.1 } },
  "/learn": { desktop: { words: 870, screens: 4.6 }, phone: { words: 870, screens: 7.3 } },
  "/about": { desktop: { words: 400, screens: 2.9 }, phone: { words: 378, screens: 3.7 } },
  "/terms": { desktop: { words: 275, screens: 2.3 }, phone: { words: 250, screens: 3 } },
  [SEEDED_PROFILE]: { desktop: { words: 85, screens: 1.3 }, phone: { words: 85, screens: 2.3 } },
};
/** Folding alone must not meet the goal: the words of all pages with every fold open, 85% of what they were. */
const TOTAL_OPEN_WORDS: Record<SizeName, number> = { desktop: 2940, phone: 2955 };

const LOBBY_STATS = { handsSettled: 90, handsPerHour: 120, avgPotBb: 12.5 };
const LOBBY_TABLES = [
  lobbyTable(1, 8, { maxSeats: 9, stats: LOBBY_STATS }),
  lobbyTable(2, 6, { stats: LOBBY_STATS }),
  lobbyTable(3, 0, { houseBots: 2, stats: LOBBY_STATS }),
];

const LIMIT_RETRIES = 4;
const LIMITED = 429;
const LIMIT_WAIT_MS = 16_000;
const STABLE_SAMPLES = 5;
const SAMPLE_MS = 100;
const SETTLE_LIMIT_MS = 10_000;

/**
 * The same tables and an empty chat room on every run: the e2e server has no tables, and its chat holds whatever earlier
 * specs wrote, which would change the word count of `/`.
 */
async function script(page: Page): Promise<void> {
  await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: LOBBY_TABLES } }));
  const chat = { messages: [], connected: 1, you: "signed-out", moderator: false, wsUrl: `${WEB_ORIGIN.replace("http", "ws")}/scripted-chat` };
  await page.route("**/api/chat", (route) => route.fulfill({ json: { success: true, data: chat } }));
  await page.routeWebSocket("**/scripted-chat", () => {});
}

/** What a page fetches or finds out after it has loaded. A page with no entry is ready with its h1. */
async function expectContent(page: Page, path: string): Promise<void> {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  if (path === "/" || path === "/login") {
    await expect(page.getByTestId("step-wallet").getByRole("link", { name: "Install MetaMask" })).toBeVisible();
  }
  if (path === "/") {
    await expect(page.getByTestId("landing")).toBeVisible();
    await expect(page.getByTestId("lobby-row-3")).toBeVisible();
    await expect(page.getByTestId("lobby-chat")).toBeVisible();
  }
  if (path === "/leaderboard") await expect(page.getByTestId("leaderboard-row").first()).toBeVisible();
  if (path === SEEDED_PROFILE) await expect(page.getByTestId("stat-netWei")).toBeVisible();
}

/**
 * Settled: the page's own content is there, the fonts are loaded, and the page's height and the main area's text have
 * stayed the same for STABLE_SAMPLES samples in a row, SAMPLE_MS apart.
 */
async function open(page: Page, path: string): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await script(page);
  // The test server takes 300 requests a minute from one address, and the whole suite comes from one. A page asked for
  // beyond that answers 500; the limit's window is a minute, so wait and ask again. Only the limit is waited out: a
  // page that fails while the server still answers fails here.
  let response = await page.goto(path);
  for (let tries = 0; response?.status() !== 200 && tries < LIMIT_RETRIES; tries++) {
    const probe = await page.request.get(LIMIT_PROBE, { headers: RENDER_ADDRESS });
    if (probe.status() !== LIMITED) break;
    await page.waitForTimeout(LIMIT_WAIT_MS);
    response = await page.goto(path);
  }
  expect(response?.status()).toBe(200);
  await expectContent(page, path);
  await page.evaluate(
    async ({ samples, everyMs, limitMs }) => {
      await document.fonts.ready;
      const read = (): string => `${document.documentElement.scrollHeight}\n${document.querySelector("main")?.innerText ?? ""}`;
      const end = performance.now() + limitMs;
      let last = read();
      for (let same = 0; same < samples; ) {
        if (performance.now() > end) throw new Error(`the page did not settle in ${limitMs} ms`);
        await new Promise((resolve) => setTimeout(resolve, everyMs));
        const now = read();
        same = now === last ? same + 1 : 0;
        last = now;
      }
    },
    { samples: STABLE_SAMPLES, everyMs: SAMPLE_MS, limitMs: SETTLE_LIMIT_MS },
  );
}

interface Shape {
  screens: number;
  words: number;
  wordsOpen: number;
  h2: number;
  folds: number;
}

/** Runs in the page. `screens`, `words` and `h2` are read with every fold closed. */
function measure(): Shape {
  const main = document.querySelector("main");
  if (!main) throw new Error("the page has no main element");
  const setOpen = (open: boolean): void => document.querySelectorAll("details").forEach((one) => (one.open = open));
  // A word holds a letter or a digit, so a dash or a dot that stands alone is none.
  const countWords = (): number => main.innerText.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  // A heading for screen readers only sits in a clipped box of 1 px.
  const isSeen = (el: Element): boolean => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 1;

  setOpen(true);
  const wordsOpen = countWords();
  setOpen(false);
  return {
    screens: Math.round((document.documentElement.scrollHeight / window.innerHeight) * 10) / 10,
    words: countWords(),
    wordsOpen,
    h2: [...main.querySelectorAll("h2")].filter(isSeen).length,
    folds: main.querySelectorAll("details, button[aria-expanded]").length,
  };
}

/** Merged into the file at each measurement: a failed test restarts the worker, which would lose numbers kept in memory. */
function record(testInfo: TestInfo, path: string, size: SizeName, shape: Shape): void {
  const dir = testInfo.project.outputDir;
  const file = join(dir, "site-shape.json");
  const all: Record<string, Partial<Record<SizeName, Shape>>> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  all[path] = { ...all[path], [size]: shape };
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(all, null, 2)}\n`);
}

for (const { name, viewport, hasTouch } of SIZES) {
  test.describe(`page shape on a ${name} screen`, () => {
    test.use({ viewport, hasTouch });
    // Room for the waits above.
    test.setTimeout(150_000);

    for (const path of PAGES) {
      test(`${path} stays within its budget`, async ({ page }, testInfo) => {
        await open(page, path);
        const shape = await page.evaluate(measure);
        record(testInfo, path, name, shape);
        // A picture of each page for the before and after of a redesign.
        await page.screenshot({ path: join(testInfo.project.outputDir, "site-shape-shots", `${path === "/" ? "home" : path.slice(1).replace(/[^a-z0-9]+/gi, "-")}-${name}.png`), fullPage: true });
        console.log(
          `site-shape ${path.padEnd(20)} ${name.padEnd(8)} screens ${shape.screens.toFixed(1)}  words ${shape.words}  wordsOpen ${shape.wordsOpen}  h2 ${shape.h2}  folds ${shape.folds}`,
        );
        const budget = BUDGETS[path]?.[name] ?? NO_LIMIT;
        expect.soft(shape.words, `${path} on ${name}: ${shape.words} words, budget ${budget.words}`).toBeLessThanOrEqual(budget.words);
        expect.soft(shape.screens, `${path} on ${name}: ${shape.screens} screens, budget ${budget.screens}`).toBeLessThanOrEqual(budget.screens);
      });

      test(`${path} opens its first fold by keyboard`, async ({ page }) => {
        await open(page, path);
        const fold = page.locator("details").first();
        test.skip((await fold.count()) === 0, "the page has no fold");
        await fold.evaluate((el) => ((el as HTMLDetailsElement).open = false));
        const summary = fold.locator(":scope > summary");
        await summary.focus();
        await expect(summary).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(fold).toHaveAttribute("open", "");
        await expect(fold.locator(":scope > :not(summary)").first()).toBeVisible();
      });
    }

    test("all pages together stay within the total of words", async ({}, testInfo) => {
      const file = join(testInfo.project.outputDir, "site-shape.json");
      const all: Record<string, Partial<Record<SizeName, Shape>>> = JSON.parse(readFileSync(file, "utf8"));
      // /learn came after the total was set, so it is measured above and left out of the sum.
      const measured = PAGES.filter((path) => path !== "/learn").map((path) => all[path]?.[name]);
      expect(measured.every((shape) => shape !== undefined), "every page was measured before the total").toBe(true);
      const total = measured.reduce((sum, shape) => sum + (shape?.wordsOpen ?? 0), 0);
      console.log(`site-shape all pages            ${name.padEnd(8)} wordsOpen ${total}`);
      expect(total, `all pages on ${name}: ${total} words with every fold open, budget ${TOTAL_OPEN_WORDS[name]}`).toBeLessThanOrEqual(TOTAL_OPEN_WORDS[name]);
    });
  });
}
