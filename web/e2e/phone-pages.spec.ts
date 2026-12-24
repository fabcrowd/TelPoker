import { expect, test, type Locator, type Page } from "@playwright/test";

const SEEDED_NAME = "river_rat";
/** The longest username the rules allow (16 characters), with wide letters. The seed has none, so the tests write it into the page. */
const LONGEST_NAME = "mmwwmmwwmmwwmmww";
/** A nine-digit chip amount. This server shows TEL and its seed wins far less, so the tests write it into the page. */
const HUGE_FIGURE = "+888,888,888";
const PHONES = [
  { width: 390, height: 664 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
];
const SIDEWAYS_PHONE = { width: 844, height: 390 };
const SLACK = 1;
/** Padding and gaps the stacked hero may add to its words and its picture. */
const HERO_SPARE_PX = 90;

async function box(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await target.boundingBox();
  if (!found) throw new Error("the element has no box");
  return found;
}

/** Whole on the first screen and not under anything, such as the chat bar pinned to the window's bottom. */
async function expectOnFirstScreen(page: Page, target: Locator, label: string): Promise<void> {
  const { y, height } = await box(target);
  expect(y + height, `${label}: bottom edge`).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
  const uncovered = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    // Clear of rounded corners, which a hit test leaves out.
    return [r.top + 2, r.bottom - 2].every((at) => [0.25, 0.75].every((share) => el.contains(document.elementFromPoint(r.left + r.width * share, at))));
  });
  expect(uncovered, `${label}: covered by something else`).toBe(true);
}

async function openLanding(page: Page): Promise<{ picture: Locator; headline: Locator; actions: Locator[] }> {
  await page.goto("/");
  const landing = page.getByTestId("landing");
  const headline = page.getByRole("heading", { level: 1 });
  await expect(headline).toBeVisible();
  await page.evaluate(async () => void (await document.fonts.ready));
  return {
    picture: page.locator("svg", { has: page.getByTestId("landing-table") }),
    headline,
    actions: [landing.getByRole("link", { name: "Take a seat" }).first(), landing.getByRole("link", { name: "How it works" })],
  };
}

for (const viewport of [...PHONES, SIDEWAYS_PHONE]) {
  test.describe(`phone pages at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    const sideways = viewport.width > viewport.height;

    test("the landing shows its whole picture, headline and buttons", async ({ page }) => {
      const { picture, headline, actions } = await openLanding(page);
      const drawn = await box(picture);
      expect(drawn.x, "the picture's left edge").toBeGreaterThanOrEqual(-SLACK);
      expect(drawn.x + drawn.width, "the picture's right edge").toBeLessThanOrEqual(viewport.width + SLACK);
      await expectOnFirstScreen(page, headline, "headline");
      for (const [i, action] of actions.entries()) await expectOnFirstScreen(page, action, `button ${i + 1}`);

      const hero = await box(page.locator("section[aria-labelledby=landing-title]"));
      if (sideways) {
        expect(hero.height, "the hero's height").toBeLessThanOrEqual(viewport.height);
      } else {
        const words = await box(headline.locator(".."));
        expect(hero.height - words.height - drawn.height, "height the hero's content does not need").toBeLessThanOrEqual(HERO_SPARE_PX);
      }
    });

    if (sideways) return;

    test("the profile cuts no figure", async ({ page }) => {
      await page.goto(`/players/${SEEDED_NAME}`);
      const value = page.getByTestId("stat-netWei");
      await expect(value).toBeVisible();
      await page.evaluate(async () => void (await document.fonts.ready));
      await value.evaluate((el, text) => (el.textContent = text), `${HUGE_FIGURE} chips`);
      for (const stat of ["netWei", "bb100", "hands"]) {
        const { needed, room, oneLine } = await page.getByTestId(`stat-${stat}`).evaluate((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return {
            needed: range.getBoundingClientRect().width,
            room: el.getBoundingClientRect().width,
            oneLine: range.getClientRects().length === 1,
          };
        });
        expect(needed, `${stat}: text width against its box`).toBeLessThanOrEqual(room + SLACK);
        expect(oneLine, `${stat}: on one line`).toBe(true);
      }
    });

    test("the leaderboard breaks no name and no figure", async ({ page }) => {
      await page.goto("/leaderboard");
      const row = page.getByTestId("leaderboard-row").first();
      await expect(row).toBeVisible();
      await page.evaluate(async () => void (await document.fonts.ready));
      const link = row.getByRole("link");
      const value = row.getByTestId("leaderboard-value");
      await link.evaluate((el, text) => (el.textContent = text), LONGEST_NAME);
      await value.evaluate((el, text) => (el.textContent = text), HUGE_FIGURE);

      const name = await link.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        const cell = el.closest("th")?.getBoundingClientRect();
        const own = el.getBoundingClientRect();
        return { lines, inCell: !!cell && own.right <= cell.right + 1, shown: own.width };
      });
      expect(name.lines, "lines of the name").toBe(1);
      expect(name.inCell, "the name stays in its cell").toBe(true);
      // An ellipsis after two letters would not be a name.
      expect(name.shown, "width left for the name").toBeGreaterThanOrEqual(80);

      const figure = await value.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const cell = el.getBoundingClientRect();
        return { lines: range.getClientRects().length, left: text.left - cell.left, right: cell.right - text.right };
      });
      expect(figure.lines, "lines of the figure").toBe(1);
      expect(figure.left, "figure against the cell's left edge").toBeGreaterThanOrEqual(0);
      expect(figure.right, "figure against the cell's right edge").toBeGreaterThanOrEqual(0);
    });
  });
}
