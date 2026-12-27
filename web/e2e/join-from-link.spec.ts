// Joining from a link on an upright phone whose browser says the page is taller than what can be seen (an iPhone browser opened
// from another app): the step that takes a seat must lie inside the visible area, and a tap on it or on an empty seat must work.
// The fault is simulated: the window stays at the layout's height (100dvh), and a script before the page's own reports less.
import type { PublicSeatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { chromium, expect, test, webkit, type Page } from "@playwright/test";
import { createProfile, freshName, signIn } from "./account";
import { WEB_ORIGIN } from "./ports";

const SIZES = [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 320, height: 568 }];
/** How much higher the layout is than what can be seen. */
const HIDDEN_PX = 120;
const TOLERANCE_PX = 0.5;

// The harness runs no table service, so the game channel is scripted (as in table-phone.spec.ts).
const LEDGER = "0x00000000000000000000000000000000000000a1";
const wei = (n: number): string => (BigInt(n) * 10n ** 15n).toString();
const rules: PublicTableState["rules"] = { smallBlind: wei(1), bigBlind: wei(2), minBuyIn: wei(40), maxBuyIn: wei(200), maxSeats: 6, rakeBps: 0, rakeCap: "0", actionSeconds: 45 };
const CONFIG: TableServiceConfig = {
  chainId: 2017,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: "0x00000000000000000000000000000000000000b2", handLedger: LEDGER },
  tables: [{ table: 1, rules }],
  wsUrl: "ws://localhost:3100/scripted-table",
  explorerUrl: null,
};
// Two seats are taken, so four are empty.
const SEATS: PublicSeatView[] = ["ann", "bob"].map((username, seat) => ({ seat, username, country: "NL", stack: wei(1000), leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false }));
const STATE: PublicTableState = { table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: SEATS, pending: [], lastResult: null, handsPlayed: 0, hand: null };

async function scriptTable(page: Page): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: STATE }));
  });
}

/** From the next page load on, both heights a script can read are `HIDDEN_PX` less than the window's. */
async function shortenVisibleArea(page: Page): Promise<void> {
  await page.addInitScript((hidden) => {
    const height = (): number => document.documentElement.clientHeight - hidden;
    Object.defineProperty(window, "innerHeight", { configurable: true, get: height });
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: height });
  }, HIDDEN_PX);
}

/** The element lies wholly inside what can be seen, without any scroll. */
async function expectSeen(page: Page, testId: string, size: { width: number; height: number }): Promise<void> {
  const where = `${testId} at ${size.width}x${size.height}`;
  const limit = size.height - HIDDEN_PX + TOLERANCE_PX;
  await expect.poll(async () => { const box = await page.getByTestId(testId).boundingBox(); return box === null ? Infinity : box.y + box.height; }, { message: where }).toBeLessThanOrEqual(limit);
  const box = (await page.getByTestId(testId).boundingBox())!;
  expect(box.y, where).toBeGreaterThanOrEqual(0);
  expect(await page.evaluate(() => window.scrollY), where).toBe(0);
}

for (const size of SIZES) {
  test(`signed out at ${size.width}x${size.height}: the sign-in step is seen, and an empty seat leads to the sign-in and back`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: size, hasTouch: true });
    const page = await context.newPage();
    await scriptTable(page);
    await shortenVisibleArea(page);
    await page.goto("/table/1");
    await expect(page.getByTestId("action-band")).toContainText("Sign in to take a seat");
    await expectSeen(page, "connect-button", size);
    await expect(page.getByTestId("connect-button")).toHaveText("Sign in to play");
    await page.getByRole("button", { name: "Seat 4, empty" }).tap();
    await page.waitForURL("**/login?next=%2Ftable%2F1");
    await context.close();
  });
}

test("signed in and not seated: the way to sit is seen, and an empty seat opens it", async ({ browser }) => {
  const context = await browser.newContext({ viewport: SIZES[0]!, hasTouch: true });
  const page = await context.newPage();
  await signIn(page);
  await createProfile(page, freshName());
  await scriptTable(page);
  await shortenVisibleArea(page);
  for (const size of SIZES) {
    await page.setViewportSize(size);
    await page.goto("/table/1");
    // The test wallet is on no network yet, so the step before sitting is the switch.
    await expect(page.getByTestId("switch-network")).toBeVisible();
    await expectSeen(page, "switch-network", size);
  }
  // The wallet serves the chain methods from here on, so the switch that the seat asks for goes through.
  await page.evaluate(() => (window as unknown as { __testWallet: { setChain(id: string): void } }).__testWallet.setChain("0x1"));
  await page.getByRole("button", { name: "Seat 4, empty" }).tap();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __testWallet: { requests: { method: string }[] } }).__testWallet.requests.some((r) => r.method === "wallet_switchEthereumChain"))).toBe(true);
  await context.close();
});

/** The owner's iPhone in Chrome shows about this much of the page. */
const IPHONE_VIEW = { width: 393, height: 675 };

/** The watching panel as drawn, with nothing faked: all of it lies in the window, and none of its content is cut. */
async function expectPanelWhole(page: Page, control: string): Promise<void> {
  await expect(page.getByTestId(control)).toBeVisible();
  // The panel takes the step over once the page knows it is on an upright phone.
  await expect(page.getByTestId("action-band").getByTestId(control)).toBeVisible();
  await expect.poll(async () => { const box = await page.getByTestId("action-band").boundingBox(); return box === null ? Infinity : box.y + box.height; }).toBeLessThanOrEqual(IPHONE_VIEW.height + TOLERANCE_PX);
  const panel = await page.getByTestId("action-band").evaluate((band) => ({
    height: band.getBoundingClientRect().height,
    cut: band.scrollHeight - band.clientHeight,
    outside: [...band.querySelectorAll("button, a")].filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().bottom > band.getBoundingClientRect().bottom + 0.5).map((e) => e.textContent),
  }));
  console.log(`panel at ${IPHONE_VIEW.width}x${IPHONE_VIEW.height} with ${control}: ${JSON.stringify(panel)}`);
  expect(panel.cut).toBeLessThanOrEqual(1);
  expect(panel.outside).toEqual([]);
  await expect(page.getByTestId(control)).toBeInViewport({ ratio: 1 });
}

// Both engines: WebKit is the one under every iPhone browser, though a desktop build of it is not an iPhone.
for (const engine of [chromium, webkit]) {
  test(`${engine.name()}: the watching panel is whole, signed out and signed in without a seat`, async () => {
    const browser = await engine.launch({ channel: engine === chromium ? "chrome" : undefined });
    const context = await browser.newContext({ baseURL: WEB_ORIGIN, viewport: IPHONE_VIEW, hasTouch: true });
    const page = await context.newPage();
    await emptyChain(page);
    await scriptTable(page);
    await page.goto("/table/1");
    await expectPanelWhole(page, "connect-button");
    const player = await context.newPage();
    await signIn(player);
    await createProfile(player, freshName());
    await scriptTable(player);
    await emptyChain(player);
    await player.goto("/table/1");
    await expectPanelWhole(player, "switch-network");
    await browser.close();
  });
}

const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

/** The public node, answered here: every word it is asked for is zero (no lobby balance, no session key). Nothing leaves this machine. */
const emptyChain = (page: Page): Promise<unknown> =>
  page.route(/rpc|adiri|telcoin\.network/i, async (route) => {
    const body = route.request().postDataJSON() as { id: number; method: string } | { id: number; method: string }[] | null;
    if (body === null) return route.fallback();
    const answer = ({ id, method }: { id: number; method: string }) => ({ jsonrpc: "2.0", id, result: method === "eth_chainId" ? "0x7e1" : method === "eth_call" ? `0x${"0".repeat(128)}` : "0x0" });
    return route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });

for (const [name, options, link] of [
  ["a computer without a wallet", { viewport: { width: 1280, height: 800 } }, "Get MetaMask"],
  ["an iPad that says it is a Mac", { viewport: { width: 1024, height: 1366 }, hasTouch: true, userAgent: IPAD_AS_MAC }, "Open in MetaMask"],
] as const) {
  test(`signed in on ${name}: no network is claimed, and the step offers what works there`, async ({ browser }) => {
    const context = await browser.newContext(options);
    // An iPad is told from a Mac by its touch points.
    if ("hasTouch" in options) await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
    const first = await context.newPage();
    await signIn(first);
    await createProfile(first, freshName());
    // A second page of the same browser: the session is there, the injected wallet is not.
    const page = await context.newPage();
    await emptyChain(page);
    await scriptTable(page);
    await page.goto("/table/1");
    await expect(page.getByTestId("no-wallet").first()).toContainText("No wallet was found in this browser");
    await expect(page.getByTestId("no-wallet-link").first()).toHaveText(link);
    await expect(page.getByTestId("switch-network")).toHaveCount(0);
    await expect(page.getByTestId("table-page")).not.toContainText("is not on");
    await context.close();
  });
}

test("the invitation: a page higher than its window can still be scrolled to the panel", async ({ browser }) => {
  const size = SIZES[2]!;
  const context = await browser.newContext({ viewport: size, hasTouch: true });
  const page = await context.newPage();
  await scriptTable(page);
  await page.goto("/table/1");
  await expect(page.getByTestId("connect-button")).toBeVisible();
  // Where everything fits there is nothing to scroll.
  const overflow = (): Promise<number> => page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight);
  expect(await overflow()).toBeLessThanOrEqual(1);
  // As if the height the page took were more than the window has.
  await page.evaluate((px) => document.documentElement.style.setProperty("--visible-h", `${px}px`), size.height + HIDDEN_PX);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByTestId("connect-button")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await context.close();
});

test("a height that is too large at first and then right, with no event, is taken up", async ({ browser }) => {
  const size = SIZES[0]!;
  const context = await browser.newContext({ viewport: size, hasTouch: true });
  const page = await context.newPage();
  await scriptTable(page);
  // The first 600 ms say the whole window can be seen; afterwards 120 px less, and nothing announces it.
  await page.addInitScript((hidden) => {
    let late = false;
    setTimeout(() => (late = true), 600);
    const height = (): number => document.documentElement.clientHeight - (late ? hidden : 0);
    Object.defineProperty(window, "innerHeight", { configurable: true, get: height });
    Object.defineProperty(window.visualViewport!, "height", { configurable: true, get: height });
  }, HIDDEN_PX);
  await page.goto("/table/1");
  await expect(page.getByTestId("action-band").getByTestId("connect-button")).toBeVisible();
  await expectSeen(page, "connect-button", size);
  await context.close();
});

test("signed out: the tap area of an empty seat overflows no seat's box", async ({ browser }) => {
  const context = await browser.newContext({ viewport: SIZES[0]!, hasTouch: true });
  const page = await context.newPage();
  await scriptTable(page);
  await page.goto("/table/1");
  for (const size of [SIZES[0]!, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    await expect(page.getByTestId("empty-seat-3")).toBeVisible();
    // The stage rescales a moment after the window changed.
    await page.waitForTimeout(500);
    const plates = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid^="seat-"][data-testid$="-plate"]')].map((e) => {
        const box = e.getBoundingClientRect();
        return { id: e.dataset.testid, over: e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight, box: [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 10) / 10) };
      }),
    );
    console.log(`seats at ${size.width}x${size.height} ${JSON.stringify(plates.map((p) => p.box))}`);
    expect(plates).toHaveLength(6);
    expect.soft(plates.filter((p) => p.over).map((p) => p.id), `at ${size.width}x${size.height}`).toEqual([]);
  }
  await context.close();
});

test("the practice table takes the visible height too", async ({ browser }) => {
  const size = SIZES[0]!;
  const context = await browser.newContext({ viewport: size, hasTouch: true });
  const page = await context.newPage();
  await shortenVisibleArea(page);
  await page.goto("/practice");
  await expect(page.getByTestId("seat-1-plate")).toBeVisible();
  await expect.poll(async () => (await page.getByTestId("practice-page").boundingBox())!.height).toBeLessThanOrEqual(size.height - HIDDEN_PX + TOLERANCE_PX);
  await context.close();
});
