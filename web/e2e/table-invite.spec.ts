// The invite to this table: the button is in view in the action area (and in the top bar on a wide window), is large enough to tap,
// the panel lies inside the window and, on an upright phone, above the action area, and Copy puts the exact link on the clipboard.
// A friend who signs in from the table's bar ends at that table.
import type { PublicSeatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

const SIZES = [
  { width: 360, height: 800, wide: false },
  { width: 390, height: 844, wide: false },
  { width: 844, height: 390, wide: false },
  { width: 1101, height: 800, wide: true },
  { width: 1280, height: 800, wide: true },
];
const MIN_HIT_PX = 44;
const TOLERANCE_PX = 0.5;

// The harness runs no table service, so the game channel is scripted (as in table-phone.spec.ts).
const LEDGER = "0x00000000000000000000000000000000000000a1";
const wei = (n: number): string => (BigInt(n) * 10n ** 15n).toString();
const rules: PublicTableState["rules"] = { smallBlind: wei(1), bigBlind: wei(2), minBuyIn: wei(40), maxBuyIn: wei(200), maxSeats: 6, rakeBps: 0, rakeCap: "0", actionSeconds: 45 };
const CONFIG: TableServiceConfig = {
  chainId: 2017,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: "0x00000000000000000000000000000000000000b2", handLedger: LEDGER },
  tables: [{ table: 1, rules }],
  wsUrl: `ws://localhost:${WEB_PORT}/scripted-table`,
  explorerUrl: null,
};
const seatsFor = (me: string): PublicSeatView[] =>
  [me, "bob"].map((username, seat) => ({ seat, username, country: "NL", stack: wei(100), leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false }));
const stateFor = (me: string): PublicTableState => ({ table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: seatsFor(me), pending: [], lastResult: null, handsPlayed: 1, hand: null });

async function scriptTable(page: Page, state: PublicTableState): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state }));
  });
}

test.describe("the invite to a table", () => {
  let context: BrowserContext;
  let page: Page;
  const me = `e2e_${Math.random().toString(36).slice(2, 10)}`;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ viewport: SIZES[0]!, hasTouch: true, permissions: ["clipboard-read", "clipboard-write"] });
    page = await context.newPage();
    await installWallet(page);
    await page.goto("/login");
    await page.getByTestId("login-button").click();
    await page.waitForURL("**/welcome");
    await page.getByTestId("username-input").fill(me);
    await expect(page.getByTestId("username-availability")).toContainText("Available");
    await page.getByTestId("country-select").selectOption("NL");
    await page.getByTestId("welcome-submit").click();
    await page.waitForURL((url) => url.pathname === "/");
    await scriptTable(page, stateFor(me));
  });

  test.afterAll(async () => {
    await context?.close();
  });

  for (const size of SIZES) {
    test(`copies the link at ${size.width}x${size.height}`, async () => {
      await page.setViewportSize(size);
      await page.goto("/table/1");
      await expect(page.getByTestId("seat-1-plate")).toBeVisible();
      const button = page.getByTestId("band-invite");
      await expect(button).toBeInViewport();
      // The 44 px press area is the button's own box or the one around it (.tp-btn.small::after).
      const hit = await button.evaluate((el) => Math.max(el.getBoundingClientRect().height, parseFloat(getComputedStyle(el, "::after").height) || 0));
      expect(hit).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
      const band = (await page.getByTestId("action-band").boundingBox())!;
      if (size.wide) {
        await expect(page.getByTestId("topbar-invite")).toBeInViewport();
        const bar = (await page.getByTestId("top-bar").boundingBox())!;
        const inBar = (await page.getByTestId("topbar-invite").boundingBox())!;
        expect(inBar.y + inBar.height).toBeLessThanOrEqual(bar.y + bar.height + TOLERANCE_PX);
        const overflow = await page.getByTestId("top-bar").evaluate((el) => [el, ...el.querySelectorAll("h1, [data-testid='table-meta-head']")].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0).map((e) => e.tagName));
        expect(overflow, "nothing in the bar is cut").toEqual([]);
        expect(bar.height, "the bar does not wrap").toBeLessThanOrEqual(72);
      }
      await button.click();

      const panel = page.getByRole("dialog", { name: "Invite a friend to Table 1" });
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-TOLERANCE_PX);
      expect(box.y).toBeGreaterThanOrEqual(-TOLERANCE_PX);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + TOLERANCE_PX);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height + TOLERANCE_PX);

      if (!size.wide && size.height > size.width) expect(box.y + box.height).toBeLessThanOrEqual(band.y + TOLERANCE_PX);

      const link = `${new URL(page.url()).origin}/table/1`;
      await expect(panel.getByRole("textbox")).toHaveValue(link);
      await panel.getByRole("button", { name: "Copy link" }).click();
      await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
    });
  }
});

test("a friend who signs in from the table's bar picks a username and is back at the table", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await installWallet(page);
  const name = `e2e_${Math.random().toString(36).slice(2, 10)}`;
  await scriptTable(page, stateFor("alice"));
  await page.goto("/table/1");
  await page.getByTestId("header-sign-in").click();
  await page.waitForURL("**/login?next=%2Ftable%2F1");
  await page.getByTestId("login-button").click();
  await page.waitForURL("**/welcome?next=%2Ftable%2F1");
  await page.getByTestId("username-input").fill(name);
  await expect(page.getByTestId("username-availability")).toContainText("Available");
  await page.getByTestId("country-select").selectOption("NL");
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname === "/table/1");
  await context.close();
});
