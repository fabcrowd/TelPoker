import { expect, test, type Locator, type Page } from "@playwright/test";
import { WEB_ORIGIN } from "./ports";

/** A visitor with no wallet plays the practice table, and the page talks to nothing while they do. */

const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true },
];
const MIN_TAP_PX = 44;
const STATIC_FILES = ["/favicon.svg", "/favicon.ico", "/manifest.webmanifest"];

/** Everything the page does that a practice table must not. Filled while the test runs. */
async function watch(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:" || url.protocol === "blob:") return;
    if (request.method() !== "GET") problems.push(`${request.method()} ${url.href}`);
    if (url.origin !== WEB_ORIGIN) problems.push(`another origin: ${url.href}`);
    if (url.pathname.startsWith("/api/")) problems.push(`the API: ${url.pathname}`);
    // The page itself and its own files. Anything else, a page fetched ahead of a press among them, is one request too many.
    const own = /^\/(_next|icons)\//.test(url.pathname) || STATIC_FILES.includes(url.pathname) || (request.isNavigationRequest() && url.pathname === "/practice");
    if (!own) problems.push(`more than the page's own files: ${url.pathname}${url.search}`);
  });
  page.on("websocket", (socket) => problems.push(`a WebSocket: ${socket.url()}`));
  await page.addInitScript(() => {
    const seen = window as unknown as { walletReads: number; walletAsks: number };
    seen.walletReads = 0;
    seen.walletAsks = 0;
    // Wallet discovery (EIP-6963): a page that looks for wallets asks them to announce themselves.
    window.addEventListener("eip6963:requestProvider", () => {
      seen.walletAsks += 1;
    });
    Object.defineProperty(window, "ethereum", {
      configurable: true,
      get() {
        seen.walletReads += 1;
        return undefined;
      },
    });
  });
  return problems;
}

async function press(target: Locator, hasTouch: boolean): Promise<void> {
  if (hasTouch) await target.tap();
  else await target.click();
}

const myCards = (page: Page): Promise<string[]> => page.getByTestId("own-hole").locator("[data-card]").evaluateAll((cards) => cards.map((card) => card.getAttribute("data-card") ?? ""));

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function expectActionButtonsInReach(page: Page, viewport: { width: number; height: number }): Promise<void> {
  const buttons = page.locator('[data-testid="action-bar"] .tp-actions button');
  expect(await buttons.count()).toBeGreaterThanOrEqual(2);
  for (const button of await buttons.all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
    const box = await button.boundingBox();
    // A 44 px button at a fraction of a pixel is measured as 43.9999 px.
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(MIN_TAP_PX - 0.01);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
  }
}

for (const { name, viewport, hasTouch } of SCREENS) {
  test.describe(`the practice table on a ${name} screen`, () => {
    test.use({ viewport, hasTouch });

    test("a whole hand is played with the real buttons, and the next one is dealt", async ({ page }) => {
      const problems = await watch(page);
      await page.goto("/practice?seed=7");
      await expect(page.getByRole("heading", { level: 1, name: "Practice table" })).toBeVisible();
      await expect(page.getByText("Nothing is at stake. You play three computer players.")).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      await expect(page.getByTestId("own-hole").locator("[data-card]")).toHaveCount(2);
      const first = await myCards(page);

      const next = page.getByRole("button", { name: "Next hand" });
      const passive = page.getByTestId("act-check").or(page.getByTestId("act-call"));
      let turns = 0;
      for (let step = 0; step < 40; step++) {
        // The computer players take up to 1.5 s each.
        await expect(next.or(passive)).toBeVisible({ timeout: 20_000 });
        if (await next.isVisible()) break;
        if (turns === 0) await expectActionButtonsInReach(page, viewport);
        turns += 1;
        await press(passive, hasTouch);
      }
      expect(turns).toBeGreaterThan(0);
      await expect(next).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("result-line")).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);

      const nextBox = await next.boundingBox();
      expect(nextBox?.height ?? 0).toBeGreaterThanOrEqual(48);
      // On a phone it spans the action band but for the band's own padding.
      if (hasTouch) expect(nextBox?.width ?? 0).toBeGreaterThan(viewport.width - 80);
      await press(next, hasTouch);
      await expect(next).toHaveCount(0);
      await expect(page.locator('[data-testid="act-fold"]:focus')).toHaveCount(0);
      await expect.poll(() => myCards(page)).not.toEqual(first);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => (window as unknown as { walletReads: number }).walletReads)).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { walletAsks: number }).walletAsks)).toBe(0);
      expect(problems, problems.join("\n")).toEqual([]);
    });
  });
}

test.describe("the practice table on the narrowest phone", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

  test("does not scroll sideways, with the menu closed or open", async ({ page }) => {
    await page.goto("/practice?seed=7");
    await expect(page.getByTestId("own-hole")).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Menu" }).tap();
    for (const item of await page.getByRole("navigation", { name: "Practice table" }).locator("a, button").all()) {
      await expect(item).toBeInViewport({ ratio: 1 });
      expect((await item.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(MIN_TAP_PX);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
