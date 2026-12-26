import { expect, test, type Page } from "@playwright/test";
import { lobbyTable } from "../src/lib/lobby/fixtures";
import { WEB_ORIGIN } from "./ports";

/** A first-time visitor with no wallet finds the practice table and the rules from the home page. */

const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
];

/** The same table and an empty chat room on every run, as site-shape.spec.ts scripts them. */
async function openHome(page: Page, tables = [lobbyTable(1, 0)]): Promise<void> {
  await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: tables } }));
  const chat = { messages: [], connected: 1, you: "signed-out", moderator: false, wsUrl: `${WEB_ORIGIN.replace("http", "ws")}/scripted-chat` };
  await page.route("**/api/chat", (route) => route.fulfill({ json: { success: true, data: chat } }));
  await page.routeWebSocket("**/scripted-chat", () => {});
  await page.goto("/");
  // Shown once the browser has looked for a wallet, so the page takes clicks and nothing below the fold moves any more.
  await expect(page.getByTestId("step-wallet").getByRole("link", { name: "Install MetaMask" })).toBeVisible();
}

async function press(page: Page, name: string, hasTouch: boolean): Promise<void> {
  // The footer names some of these pages too: the first one a reader meets is the one pressed.
  const link = page.getByRole("main").getByRole("link", { name, exact: true }).first();
  await expect(link).toBeVisible();
  if (hasTouch) await link.tap();
  else await link.click();
}

for (const { name, viewport, hasTouch } of SCREENS) {
  test.describe(`a newcomer's ways on a ${name} screen`, () => {
    test.use({ viewport, hasTouch });

    test("one press from the home page reaches the practice table", async ({ page }) => {
      await openHome(page);
      await press(page, "Try a practice hand", hasTouch);
      await expect(page).toHaveURL(/\/practice$/);
      // The address alone would also hold for a page that is not there.
      await expect(page.getByRole("heading", { level: 1, name: "Practice table" })).toBeVisible();
    });

    test("one press from the home page reaches How to play", async ({ page }) => {
      await openHome(page);
      await press(page, "New to poker? How to play", hasTouch);
      await expect(page).toHaveURL(/\/learn$/);
      await expect(page.getByRole("heading", { level: 1, name: "How to play" })).toBeVisible();
    });

    test("the get-started steps come before the lobby's filters, with their count", async ({ page }) => {
      // The lobby shows its filters only when there is more than one table to choose from.
      await openHome(page, [lobbyTable(1, 0), lobbyTable(2, 3)]);
      const steps = await page.getByTestId("get-started").boundingBox();
      const filters = await page.getByTestId("lobby-filters").boundingBox();
      expect(steps, "the get-started steps are on the page").not.toBeNull();
      expect(filters, "the lobby's filters are on the page").not.toBeNull();
      if (steps === null || filters === null) return;
      expect(steps.y + steps.height, "the steps end above the filters").toBeLessThanOrEqual(filters.y);
      await expect(page.getByTestId("get-started")).toContainText("0 of 5 done");
    });

    test("the header's site menu lists the rules and the practice table, and in a narrow window the two main pages are tabs", async ({ page }) => {
      await openHome(page);
      const header = page.getByRole("banner");
      const nav = header.getByRole("navigation", { name: "Main" });
      // allInnerTexts reads rendered text only: the hidden label of the other width is left out.
      if (name === "desktop") {
        // The brand is a link of the header, not one of its items: two links and Help in the bar, then Sign in.
        await expect(nav.getByRole("link")).toHaveText(["Cash games", "Leaderboard"]);
        await expect(nav.getByRole("button", { name: "Help" })).toBeVisible();
        expect(await nav.getByRole("button").allInnerTexts()).toEqual(["Help"]);
        await expect(header.getByRole("link")).toHaveCount(4);
        await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
        await nav.getByRole("button", { name: "Help" }).click();
      } else {
        // On a narrow window the bar holds the brand and Sign in; the two links are tabs at the bottom, and the menu reads Menu.
        await expect(nav.getByRole("button", { name: "Menu" })).toBeVisible();
        await expect(nav.getByRole("link")).toHaveCount(0);
        expect(await nav.getByRole("button").allInnerTexts()).toEqual(["Menu"]);
        await expect(header.getByRole("link")).toHaveCount(2);
        await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
        await nav.getByRole("button", { name: "Menu" }).click();
        await expect(nav.getByRole("link", { name: "Cash games" })).toHaveCount(0);
        await expect(nav.getByRole("link", { name: "Leaderboard" })).toHaveCount(0);
        const tabs = page.getByRole("navigation", { name: "Tabs" });
        await expect(tabs.getByRole("link")).toHaveText(["Tables", "Practice", "Leaderboard", "Account"]);
      }
      await expect(nav.getByRole("link", { name: "How to play" })).toHaveAttribute("href", "/learn");
      await expect(nav.getByRole("link", { name: "Practice table" })).toHaveAttribute("href", "/practice");
    });
  });
}
