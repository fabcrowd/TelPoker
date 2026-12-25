import { expect, test } from "@playwright/test";

const SEEDED_NAME = "river_rat";
const TITLES: [path: string, title: string][] = [
  ["/help", "Help | TelcoinPoker"],
  ["/leaderboard", "Leaderboard | TelcoinPoker"],
  ["/learn", "How to play | TelcoinPoker"],
  ["/login", "Sign in | TelcoinPoker"],
  [`/players/${SEEDED_NAME}`, `${SEEDED_NAME} | TelcoinPoker`],
  ["/practice", "Practice table | TelcoinPoker"],
  ["/table/1", "Table 1 | TelcoinPoker"],
];

for (const [path, title] of TITLES) {
  test(`the tab of ${path} is titled ${title}`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveTitle(title);
  });
}
