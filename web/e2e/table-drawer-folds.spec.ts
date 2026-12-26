// The table drawer on a phone: the ways out and the money are in view without opening any fold, each fold opens by tap,
// and the drawer never scrolls sideways.
import type { PublicSeatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

const SIZES = [{ width: 360, height: 800 }, { width: 390, height: 844 }];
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

/** Neither the drawer nor the page is wider than its box. */
async function expectNoSidewaysScroll(page: Page, where: string): Promise<void> {
  const wider = await page.getByTestId("table-drawer").evaluate((drawer) =>
    [drawer, ...drawer.querySelectorAll('[role="tabpanel"]:not([hidden])'), drawer.querySelector('[role="tabpanel"]:not([hidden])')!.parentElement!, document.documentElement]
      .filter((e) => e.scrollWidth > e.clientWidth + 1)
      .map((e) => `${e.getAttribute("data-testid") ?? e.tagName}: ${e.scrollWidth} in ${e.clientWidth}`),
  );
  expect.soft(wider, where).toEqual([]);
}

/** Taps every fold of the panel open, each summary being large enough to tap. */
async function openEveryFold(page: Page, panel: string, count: number): Promise<void> {
  const summaries = page.getByTestId(panel).locator("details > summary");
  await expect(summaries).toHaveCount(count);
  for (let i = 0; i < count; i++) {
    const summary = summaries.nth(i);
    await summary.scrollIntoViewIfNeeded();
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
    await summary.tap();
    await expect(summary.locator("xpath=..")).toHaveAttribute("open", "");
  }
}

test.describe("the folds of the table drawer on a phone", () => {
  let context: BrowserContext;
  let page: Page;
  const me = `e2e_${Math.random().toString(36).slice(2, 10)}`;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ viewport: SIZES[0]!, hasTouch: true });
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
    test(`the exits and the money need no fold at ${size.width}x${size.height}`, async () => {
      await page.setViewportSize(size);
      await page.goto("/table/1");
      await expect(page.getByTestId("seat-1-plate")).toBeVisible();
      await expect(page.getByTestId("leave-table")).toBeVisible();
      await page.getByTestId("toggle-drawer").tap();

      await page.getByTestId("drawer-tab-help").tap();
      // The sheet hangs from the top edge and leaves the action controls uncovered. Polled: it slides down as it opens.
      const sheet = page.getByTestId("table-drawer");
      await expect.poll(async () => (await sheet.boundingBox())!.y).toBe(0);
      const opened = (await sheet.boundingBox())!;
      expect(opened.y + opened.height).toBeLessThanOrEqual((await page.getByTestId("action-band").boundingBox())!.y + TOLERANCE_PX);
      for (const id of ["leave-direct", "time-out-turn", "void-hand", "force-exit", "invite-friend", "trust-note"]) await expect(page.getByTestId(id)).toBeVisible();
      await openEveryFold(page, "drawer-panel-help", 2);
      await expectNoSidewaysScroll(page, "Help with every fold open");

      // This harness's wallet answers no chain read, so the balances show no figure here: only that their places are in view.
      await page.getByTestId("drawer-tab-cashier").tap();
      for (const id of ["wallet-balance", "lobby-balance", "at-table-balance", "add-tel-amount", "add-tel-button", "withdraw-amount", "withdraw-button"]) await expect(page.getByTestId(id)).toBeVisible();
      await openEveryFold(page, "drawer-panel-cashier", 1);
      const link = page.getByRole("link", { name: "How it works" });
      await link.scrollIntoViewIfNeeded();
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
      await expectNoSidewaysScroll(page, "Cashier with its fold open");
      await expect(page.getByTestId("leave-table")).toBeVisible();
    });
  }
});
