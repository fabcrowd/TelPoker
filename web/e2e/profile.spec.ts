import { expect, test, type Page } from "@playwright/test";
import { createProfile, freshName, signIn } from "./account";

const STAFF_NAME = "tilt_proof";
const HIDDEN_NAME = "cbet_king";
const SEEDED_NAME = "river_rat";
const ADDRESS_PATTERN = /0x[0-9a-fA-F]{40}/;
// One option of every part, in the order of the code: background, jacket, skin, hair, hair color, extra.
const CHOSEN_PORTRAIT = { disc: 5, coat: 2, skin: 4, hair: 6, hairColour: 7, detail: 1 };
const CHOSEN_CODE = "5.2.4.6.7.1";

async function expectVisibleFlag(flag: ReturnType<Page["locator"]>): Promise<void> {
  await expect(flag).toBeVisible();
  const box = await flag.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(0);
  expect(box?.height ?? 0).toBeGreaterThan(0);
}

test("new player signs in, picks a username and country, and lands in the lobby", async ({ page }) => {
  const wallet = await signIn(page);
  await page.waitForURL("**/welcome");

  const input = page.getByTestId("username-input");
  const availability = page.getByTestId("username-availability");
  await input.fill(SEEDED_NAME.toUpperCase());
  await expect(availability).toContainText("Taken");
  await input.fill("Telcoin_Fan");
  await expect(availability).toContainText("reserve");

  const name = freshName();
  await createProfile(page, name, "NL");
  // Signed in, the landing stays and the steps do not come back.
  await expect(page.getByTestId("landing")).toBeVisible();
  await expect(page.getByTestId("get-started")).toHaveCount(0);
  await page.goto("/account");

  await expect(page.getByTestId("account-heading")).toContainText(name);
  const flag = page.getByTestId("account-heading").locator("[data-testid=country-flag][data-country=NL]");
  await expectVisibleFlag(flag);
  await expect(flag.locator("svg")).toHaveCount(1);
  await expect(page.getByTestId("account-address")).toHaveText(wallet.address);
  await expect(page.getByTestId("header-account")).toContainText(name);
});

test("leaderboard shows flags, the sample banner, and hides excluded players", async ({ page }) => {
  await page.goto("/leaderboard");
  await expect(page.getByTestId("sample-data-banner")).toBeVisible();
  const rows = page.getByTestId("leaderboard-row");
  expect(await rows.count()).toBeGreaterThanOrEqual(10);
  for (let i = 0; i < 10; i++) {
    const flag = rows.nth(i).getByTestId("country-flag");
    await expect(flag).toHaveAttribute("data-country", /^[A-Z]{2}$/);
    await expectVisibleFlag(flag);
  }

  for (const [metric, period] of [["net", "all"], ["bb100", "all"], ["hands", "7d"]] as const) {
    await page.goto(`/leaderboard?metric=${metric}&period=${period}`);
    await expect(page.getByTestId("leaderboard-table")).toBeVisible();
    const text = await page.getByTestId("leaderboard-table").innerText();
    expect(text, `${metric}/${period}`).not.toContain(STAFF_NAME);
    expect(text, `${metric}/${period}`).not.toContain(HIDDEN_NAME);
    if (metric === "bb100") await expect(page.getByText(/at least \d+ hands/)).toBeVisible();
  }
});

test("public profile shows stats and no wallet address; unknown player is a 404", async ({ page }) => {
  await page.goto("/leaderboard");
  const first = page.getByTestId("leaderboard-row").first().getByRole("link");
  const name = (await first.innerText()).trim();
  await first.click();
  await page.waitForURL("**/players/**");

  await expect(page.getByTestId("player-heading")).toContainText(name);
  await expect(page.getByTestId("player-heading").getByTestId("country-flag")).toBeVisible();
  await expect(page.getByTestId("stat-vpip")).toHaveText(/^\d+(\.\d)?%$/);
  await expect(page.getByTestId("stat-hands")).toHaveText(/^[1-9][\d,]*$/);
  await expect(page.getByTestId("stat-netWei")).toHaveText(/TEL$/);
  expect(await page.content()).not.toMatch(ADDRESS_PATTERN);

  const response = await page.goto("/players/doesnotexist123");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("No player with that username.")).toBeVisible();
});

test("usernames are unique on the server, case-insensitively", async ({ browser }) => {
  const name = freshName();
  const first = await browser.newPage();
  await signIn(first);
  await createProfile(first, name);

  const second = await browser.newPage();
  await signIn(second);
  await second.waitForURL("**/welcome");
  const result = await second.evaluate(async (username) => {
    const response = await fetch("/api/me/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, country: "US" }),
    });
    return { status: response.status, body: (await response.json()) as { error?: { code?: string } } };
  }, name.toUpperCase());
  expect(result.status).toBe(409);
  expect(result.body.error?.code).toBe("USERNAME_TAKEN");
  await first.close();
  await second.close();
});

test("hiding from leaderboards persists after reload", async ({ page }) => {
  await signIn(page);
  await createProfile(page, freshName());
  await page.goto("/account");
  const toggle = page.getByTestId("show-on-leaderboards");
  await expect(toggle).toBeChecked();
  const patched = page.waitForResponse((r) => r.url().includes("/api/me/profile") && r.request().method() === "PATCH");
  await toggle.uncheck();
  expect((await patched).status()).toBe(200);
  await page.reload();
  await expect(page.getByTestId("show-on-leaderboards")).not.toBeChecked();
  const me = await page.evaluate(async () => (await fetch("/api/me")).json());
  expect(JSON.stringify(me)).toMatch(/"showOnLeaderboards":false/);
});

test("a portrait chosen in settings is saved, shows on the public profile, and can go back to the automatic one", async ({ page }) => {
  await signIn(page);
  const name = freshName();
  await createProfile(page, name);
  await page.goto("/account");
  const profilePatched = () => page.waitForResponse((r) => r.url().includes("/api/me/profile") && r.request().method() === "PATCH");

  await expect(page.getByTestId("portrait-editor")).toBeVisible();
  await expect(page.getByTestId("portrait-reset")).toHaveCount(0);

  for (const [part, option] of Object.entries(CHOSEN_PORTRAIT)) {
    // The label is what a player presses; the radio itself may be drawn as a swatch.
    await page.locator(`label:has([data-testid="portrait-${part}-${option}"])`).click();
    await expect(page.getByTestId(`portrait-${part}-${option}`)).toBeChecked();
  }
  await expect(page.getByTestId("portrait-preview").locator("svg")).toHaveAttribute("data-portrait-code", CHOSEN_CODE);
  const saved = profilePatched();
  await page.getByTestId("portrait-save").click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId("account-message")).toHaveText("Portrait saved.");
  await expect(page.getByTestId("portrait-save")).toBeDisabled();

  await page.reload();
  for (const [part, option] of Object.entries(CHOSEN_PORTRAIT)) await expect(page.getByTestId(`portrait-${part}-${option}`)).toBeChecked();
  await page.goto(`/players/${name}`);
  await expect(page.locator(`svg[data-portrait-code="${CHOSEN_CODE}"]`)).toBeVisible();

  await page.goto("/account");
  const restored = profilePatched();
  await page.getByTestId("portrait-reset").click();
  expect((await restored).status()).toBe(200);
  await expect(page.getByTestId("account-message")).toHaveText("Automatic portrait restored.");
  await expect(page.getByTestId("portrait-reset")).toHaveCount(0);
  const me = await page.evaluate(async () => (await fetch("/api/me")).json());
  expect(JSON.stringify(me)).toMatch(/"portrait":null/);
  await page.goto(`/players/${name}`);
  await expect(page.getByTestId("player-heading")).toContainText(name);
  await expect(page.locator("svg[data-portrait]")).not.toHaveCount(0);
  await expect(page.locator("svg[data-portrait-code]")).toHaveCount(0);
});

test("signing out returns to Sign in and protects /account", async ({ page }) => {
  await signIn(page);
  await createProfile(page, freshName());
  await page.goto("/account");
  await page.getByTestId("sign-out").click();
  await page.waitForURL("**/login");
  await expect(page.getByTestId("header-sign-in")).toBeVisible();
  await page.goto("/account");
  await page.waitForURL("**/login");
});
