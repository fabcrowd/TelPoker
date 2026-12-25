import { ADIRI_FAUCET_URL } from "@telcoinpoker/shared";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

// This server runs no table service and no faucet, so the claim step offers the public faucet only.
const step = (page: Page, id: string) => page.getByTestId(`step-${id}`);
const faucetLink = (page: Page) => step(page, "tel").getByRole("link", { name: "Get test TEL at the Adiri faucet" });

for (const path of ["/", "/login"]) {
  test(`without a wallet, ${path} says how to get one`, async ({ page }) => {
    await page.goto(path);
    await expect(step(page, "wallet")).toHaveAttribute("data-state", "attention");
    const install = step(page, "wallet").getByRole("link", { name: "Install MetaMask" });
    await expect(install).toHaveAttribute("href", "https://metamask.io/download/");
    await expect(install).toHaveAttribute("rel", "noopener noreferrer");
    await expect(step(page, "wallet").getByRole("link", { name: "Open this page in MetaMask" })).toBeHidden();
    // A later step is one line until it is the open one.
    await expect(step(page, "tel")).toHaveAttribute("data-state", "todo");
    await expect(faucetLink(page)).toBeHidden();
  });
}

test.describe("on a phone without a wallet", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("offers to open the page in MetaMask", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Open this page in MetaMask" })).toHaveAttribute("href", `https://metamask.app.link/dapp/localhost:${WEB_PORT}/`);
  });
});

test("with a wallet, the lobby names it, signs the visitor in and keeps the unfinished steps", async ({ page }) => {
  await installWallet(page);
  await page.goto("/");
  await expect(step(page, "wallet")).toHaveAttribute("data-state", "done");
  await expect(step(page, "network").getByRole("button", { name: "Add Adiri to my wallet" })).toBeVisible();
  await expect(step(page, "signIn")).toHaveAttribute("data-state", "todo");
  await expect(faucetLink(page)).toBeHidden();

  await page.getByTestId("get-started").getByTestId("login-button").click();
  await page.waitForURL("**/welcome");
  await page.goto("/");
  await expect(step(page, "signIn")).toHaveAttribute("data-state", "done");
  // Signed in without TEL: getting it is the open step, and playing waits as one line.
  await expect(faucetLink(page)).toHaveAttribute("href", ADIRI_FAUCET_URL);
  await expect(step(page, "play")).toHaveAttribute("data-state", "todo");
  await expect(step(page, "play").getByRole("link", { name: "Pick a table" })).toBeHidden();
});

test("the setup check on the help page finds what is missing", async ({ page }) => {
  const check = page.getByTestId("setup-check");
  await page.goto("/help");
  await expect(check.getByRole("link", { name: "Get MetaMask" })).toBeVisible();

  await installWallet(page);
  await page.goto("/help");
  // This wallet does not say which network it is on.
  await expect(check.getByRole("button", { name: "Switch to Adiri" })).toBeVisible();
});
