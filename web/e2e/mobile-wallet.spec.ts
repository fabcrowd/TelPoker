// A wallet with the MetaMask mobile permission bug (MetaMask/metamask-mobile issue 40127), at phone size.
import { expect, test, type Page } from "@playwright/test";
import { UNPERMITTED_MESSAGE } from "../src/lib/wallet";
import { installMobileBugWallet } from "./wallet";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

// The server takes 10 sign-in requests a minute from one address, and every spec comes from the same one. These tests use most of them,
// so wait the minute out rather than leave the next spec short.
const AUTH_WINDOW_MS = 60_000;
test.afterAll(async () => {
  test.setTimeout(AUTH_WINDOW_MS + 30_000);
  await new Promise((done) => setTimeout(done, AUTH_WINDOW_MS));
});

const step = (page: Page, id: string) => page.getByTestId(`step-${id}`);
const walletCalls = (page: Page) => page.evaluate(() => (window as unknown as { __walletCalls: string[] }).__walletCalls);

/** Adding the network is what leaves it permitted with no account. */
async function addNetwork(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(step(page, "wallet")).toHaveAttribute("data-state", "done");
  await step(page, "network").getByRole("button", { name: "Add Adiri to my wallet" }).tap();
  await expect(step(page, "network")).toHaveAttribute("data-state", "done");
  expect(await walletCalls(page)).toContain("wallet_addEthereumChain");
}

async function expectRepairedSignIn(page: Page): Promise<void> {
  await page.waitForURL("**/welcome");
  const calls = await walletCalls(page);
  expect(calls.filter((c) => c === "personal_sign")).toHaveLength(2);
  expect(calls.filter((c) => c === "wallet_revokePermissions")).toHaveLength(1);
  expect(calls.indexOf("personal_sign")).toBeLessThan(calls.indexOf("wallet_revokePermissions"));
  await page.goto("/");
  await expect(step(page, "signIn")).toHaveAttribute("data-state", "done");
  // Once the wallet has answered, a signed-in player sees the network step only if it needs something.
  await expect(step(page, "tel")).not.toContainText("Checking your balance");
  await expect(step(page, "network")).toHaveCount(0);
}

test("the lobby's steps sign in a wallet that has no account permitted on the added network", async ({ page }) => {
  await installMobileBugWallet(page);
  await addNetwork(page, "/");
  await page.getByTestId("get-started").getByTestId("login-button").tap();
  await expectRepairedSignIn(page);
});

test("the sign-in page signs in a wallet that has no account permitted on the added network", async ({ page }) => {
  await installMobileBugWallet(page);
  await addNetwork(page, "/login");
  await page.getByTestId("login-button").tap();
  await expectRepairedSignIn(page);
});

test("a wallet that cannot be reconnected is told how to fix it by hand", async ({ page }) => {
  await installMobileBugWallet(page, { canReconnect: false });
  await addNetwork(page, "/");
  await page.getByTestId("get-started").getByTestId("login-button").tap();
  await expect(page.getByTestId("login-error")).toHaveText(UNPERMITTED_MESSAGE);
  expect(new URL(page.url()).pathname).toBe("/");
  const calls = await walletCalls(page);
  expect(calls.filter((c) => c === "personal_sign")).toHaveLength(1);
  expect(calls).toContain("wallet_requestPermissions");
});
