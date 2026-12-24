import { expect, test, type Page } from "@playwright/test";

/** The folded explanations of the sign-in page, the leaderboard and a public profile. */

const SEEDED_PROFILE = "/players/river_rat";
const PAGES = [
  { path: "/login", folds: ["What signing in does"] },
  { path: "/leaderboard", folds: ["How it is computed", "Privacy"] },
  { path: SEEDED_PROFILE, folds: ["What these numbers mean"] },
];
const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
] as const;
const SLACK = 1;

async function open(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

for (const { name, viewport, hasTouch } of SCREENS) {
  test.describe(`folds on a ${name} screen`, () => {
    test.use({ viewport, hasTouch });

    for (const { path, folds } of PAGES) {
      test(`${path} opens each fold by click and by keyboard, with no sideways scroll`, async ({ page }) => {
        await open(page, path);
        const main = page.getByRole("main");
        for (const summaryText of folds) {
          const fold = main.locator("details", { has: page.locator(":scope > summary", { hasText: summaryText }) });
          const summary = fold.locator(":scope > summary");
          const body = fold.locator(":scope > :not(summary)").first();
          await expect(body).toBeHidden();
          await summary.click();
          await expect(body).toBeVisible();
          await summary.click();
          await expect(body).toBeHidden();
          await summary.focus();
          await expect(summary).toBeFocused();
          await page.keyboard.press("Enter");
          await expect(body).toBeVisible();
        }
        // Every fold is open here.
        const width = await page.evaluate(() => document.documentElement.clientWidth);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scroll").toBeLessThanOrEqual(width + SLACK);
      });
    }

    if (name === "phone") {
      test("/leaderboard shows its first ranked row on the first screen", async ({ page }) => {
        await open(page, "/leaderboard");
        const row = page.getByTestId("leaderboard-row").first();
        await expect(row).toBeVisible();
        await page.evaluate(async () => void (await document.fonts.ready));
        const box = await row.boundingBox();
        if (!box) throw new Error("the first ranked row has no box");
        expect(box.y + box.height, "the row's bottom edge").toBeLessThanOrEqual(viewport.height);
      });
    }
  });
}
