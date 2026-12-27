// Signed in, then read in a phone browser with no wallet in the page: nothing asks for a wallet or a network.
import { expect, test } from "@playwright/test";
import { installWallet } from "./wallet";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, userAgent: IPHONE });

test("a signed-in player on a phone without a wallet is asked for none", async ({ page, context }) => {
  await installWallet(page);
  await page.goto("/");
  await page.getByTestId("get-started").getByTestId("login-button").tap();
  await page.waitForURL("**/welcome");

  // A second page of the same browser: the session is there, the injected wallet is not.
  const phone = await context.newPage();
  await phone.goto("/");
  // The page knows of the session: the header offers to finish the profile, and the lobby shows a signed-in player no steps.
  await expect(phone.getByRole("banner").getByRole("link", { name: "Finish setup" })).toBeVisible();
  await expect(phone.getByTestId("get-started")).toHaveCount(0);
  const main = phone.getByRole("main");
  await expect(main.getByRole("link", { name: /MetaMask/ })).toHaveCount(0);
  await expect(main).not.toContainText("You need a wallet");
  expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
