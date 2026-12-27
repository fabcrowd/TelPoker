import { expect, test, type Page } from "@playwright/test";
import { createProfile, freshName, signIn } from "./account";

/** The logo goes to the top of the landing; "Tables" and the ways back lead to the list, clear of the header and with the focus. */

const PHONE = { width: 390, height: 844 };
const scrollY = (page: Page): Promise<number> => page.evaluate(() => window.scrollY);

test.use({ viewport: PHONE, hasTouch: true });

async function atTheList(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/#tables$/);
  await expect(page.locator("#tables")).toBeFocused();
  // The list is no control: it takes the focus without a ring.
  await expect(page.locator("#tables")).toHaveCSS("outline-style", "none");
  const title = page.getByRole("heading", { name: "Cash games" });
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => (await title.boundingBox())!.y).toBeLessThan(PHONE.height / 3);
}

test("a direct load of /#tables shows no frame around the list", async ({ page }) => {
  await page.goto("/#tables");
  await atTheList(page);
});

test("a new player from /welcome lands on the list", async ({ page }) => {
  await signIn(page);
  await createProfile(page, freshName());
  await atTheList(page);
});

test("the Tables tab leads to the list, and the logo back to the top", async ({ page }) => {
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  const logo = page.getByRole("banner").getByRole("link", { name: "TelcoinPoker" });

  // From another page.
  await page.goto("/leaderboard");
  await tabs.getByRole("link", { name: "Tables" }).click();
  await atTheList(page);
  await expect(tabs.getByRole("link", { name: "Tables" })).toHaveAttribute("aria-current", "page");

  await logo.click();
  await expect.poll(() => scrollY(page)).toBe(0);

  // Already on /.
  await tabs.getByRole("link", { name: "Tables" }).click();
  await atTheList(page);
  await logo.click();
  await expect.poll(() => scrollY(page)).toBe(0);
  await page.evaluate(() => window.scrollTo(0, 400));
  await logo.click();
  await expect.poll(() => scrollY(page)).toBe(0);
});
