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

  const voting: PublicTableState["votes"] = {
    open: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, startedBy: "bob", voters: [me, "bob"], yes: ["bob"], no: [], needed: 2, endsAtMs: Date.now() + 600_000 },
    last: null,
    blinds: "open",
    nextBlinds: { smallBlind: wei(2), bigBlind: wei(4) },
    botsOut: [],
  };
  const PLACEMENTS: readonly { name: string; width: number; height: number; state: Partial<PublicTableState>; shows: string | null }[] = [
    { name: "a small phone", width: 320, height: 568, state: {}, shows: null },
    { name: "an upright phone", width: 390, height: 844, state: {}, shows: null },
    { name: "a phone on its side", width: 844, height: 390, state: {}, shows: null },
    { name: "a vote open", width: 320, height: 568, state: { votes: voting }, shows: "vote-bar" },
    { name: "a halted table", width: 360, height: 800, state: { status: "halted", haltReason: "a test" }, shows: "table-halted" },
  ];

  for (const at of PLACEMENTS) {
    test(`the drawer takes the room's place only: ${at.name}, ${at.width}x${at.height}`, async () => {
      await page.setViewportSize(at);
      await scriptTable(page, { ...stateFor(me), ...at.state });
      await page.goto("/table/1");
      await expect(page.getByTestId("seat-1-plate")).toBeVisible();
      if (at.shows !== null) await expect(page.getByTestId(at.shows)).toBeVisible();
      // This wallet is on another network: an upright phone says so over the felt once it has asked, and the room is shorter from then.
      // A vote's notice stands in its place while one is open.
      if (at.width < at.height && at.shows !== "vote-bar") await expect(page.getByTestId("network-strip")).toBeVisible();
      const room = page.getByTestId("table-view");
      const before = (await room.boundingBox())!;
      await page.getByTestId("toggle-drawer").tap();

      const sheet = page.getByTestId("table-drawer");
      const open = (await sheet.boundingBox())!;
      const band = (await page.getByTestId("action-band").boundingBox())!;
      expect(open.y).toBeGreaterThanOrEqual(before.y - TOLERANCE_PX);
      if (at.width > at.height) expect(open.x + open.width).toBeLessThanOrEqual(band.x + TOLERANCE_PX);
      else expect(open.y + open.height).toBeLessThanOrEqual(band.y + TOLERANCE_PX);
      expect(await room.boundingBox()).toEqual(before);
      expect(await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)).toBeLessThanOrEqual(0);

      await page.getByTestId("leave-table").click({ trial: true });
      await page.getByTestId("drawer-close").click({ trial: true });
      for (const tab of await sheet.getByRole("tab").all()) await tab.click({ trial: true });
      if (at.shows === "table-halted") await expect(sheet.getByTestId("table-halted")).toBeInViewport({ ratio: 1 });

      await page.getByTestId("drawer-close").tap();
      await page.getByTestId("open-chat").tap();
      const field = page.getByTestId("chat-input");
      if (at.height >= 800) await expect(field).toBeInViewport({ ratio: 1 });
      await field.click({ trial: true });

      await expect(page.getByTestId("drawer-close")).toBeInViewport({ ratio: 1 });
      await page.getByTestId("drawer-close").tap();
      await page.getByTestId("toggle-drawer").tap();
      if (at.shows === "vote-bar" || at.height === 568) {
        // With everything scrolled to its end, what stays put (the tabs' row, and a notice) leaves the panel this much.
        const left = await sheet.evaluate((drawer) => {
          for (const box of [drawer, drawer.querySelector('[role="tabpanel"]')!.parentElement!]) box.scrollTop = box.scrollHeight;
          return drawer.getBoundingClientRect().bottom - drawer.querySelector('[role="tablist"]')!.getBoundingClientRect().bottom;
        });
        expect(left).toBeGreaterThanOrEqual(150);
      }
      await page.getByTestId("drawer-close").tap();

      if (at.shows === "table-halted") {
        // The notice moves between the room and the drawer, and is never doubled or lost.
        const notice = page.getByTestId("table-halted");
        await expect(notice).toHaveCount(1);
        await page.getByTestId("toggle-drawer").tap();
        await expect(notice).toHaveCount(1);
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(notice).toHaveCount(1);
        await page.setViewportSize(at);
        await expect(notice).toHaveCount(1);
      }
    });
  }
});
