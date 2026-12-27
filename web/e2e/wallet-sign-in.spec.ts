// The sign-in button on a phone without a wallet, and the page that the MetaMask link opens.
import type { PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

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
const STATE: PublicTableState = { table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: [], pending: [], lastResult: null, handsPlayed: 0, hand: null };

/** The harness runs no table service, so the settings and the game channel are scripted (as in table-phone.spec.ts). */
async function scriptTable(page: Page): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: STATE }));
  });
}

const PHONE_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** MetaMask's relay, held open and never answered, so that nothing reaches it and the request stays waiting. */
const holdRelay = (page: Page): Promise<void> => page.routeWebSocket(/mm-sdk-relay\.api\.cx\.metamask\.io/, (ws) => ws.onMessage(() => undefined));

test.describe("on a phone without a wallet", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, userAgent: PHONE_AGENT });

  // The harness runs no table service, so /login knows no chain and keeps the link into MetaMask's browser.
  test("the sign-in button goes to this page in MetaMask", async ({ page }) => {
    const asked: string[] = [];
    // Answered here, so nothing reaches MetaMask's host; "no content" leaves the page where it is, as a switch of apps does.
    await page.route("https://metamask.app.link/**", (route) => {
      asked.push(route.request().url());
      return route.fulfill({ status: 204 });
    });
    const link = `https://metamask.app.link/dapp/localhost:${WEB_PORT}/login?signin=metamask`;
    await page.goto("/login");
    // A real link by the time it is tapped, so that the phone opens the app and not MetaMask's web page.
    await expect(page.getByTestId("login-button")).toHaveAttribute("href", link);
    await page.getByTestId("login-button").tap();

    await expect.poll(() => asked).toEqual([link]);
    const handoff = page.getByTestId("wallet-handoff");
    await expect(handoff).toContainText("Opening MetaMask…");
    await expect(handoff.getByRole("link", { name: "Nothing happened? Open MetaMask" })).toHaveAttribute("href", link);
    await expect(handoff.getByRole("link", { name: "Get MetaMask" })).toHaveAttribute("href", "https://metamask.io/download/");
    for (const target of await handoff.getByRole("link").all()) {
      expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("the table's sign-in control connects from this browser, and its links fit the action band", async ({ page }) => {
    await holdRelay(page);
    await scriptTable(page);
    const link = `https://metamask.app.link/dapp/localhost:${WEB_PORT}/table/1?signin=metamask`;
    await page.goto("/table/1");
    const control = page.getByTestId("connect-button");
    await expect(control).not.toHaveAttribute("href", /./);
    await control.tap();

    const handoff = page.getByTestId("wallet-handoff");
    await expect(handoff.getByRole("link", { name: "Open MetaMask to approve" })).toHaveAttribute("href", /^metamask:\/\/connect\/mwp\?/);
    await expect(handoff.getByRole("link", { name: "Open this site in MetaMask" })).toHaveAttribute("href", link);
    for (const target of [control, ...(await handoff.getByRole("link").all())]) {
      // The tapped control shrinks for a moment as its press feedback, so its height is read until it has settled.
      await expect.poll(async () => (await target.boundingBox())?.height ?? 0, { message: await target.innerText() }).toBeGreaterThanOrEqual(44);
      const box = await target.boundingBox();
      expect(box).not.toBeNull();
      // The table's shell clips instead of scrolling, so each control has to be inside the screen.
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(390);
      expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

// The install message and its links stand in the table's action band, which clips what does not fit.
const INSTALL_SCREENS = [
  { name: "a desktop", size: { width: 1440, height: 900 }, hasTouch: false },
  { name: "a phone on its side that asks for desktop sites", size: { width: 844, height: 390 }, hasTouch: true },
];

for (const { name, size, hasTouch } of INSTALL_SCREENS) {
  test.describe(`without a wallet, on ${name}`, () => {
    test.use({ viewport: size, hasTouch });

    test("the table's install message and links lie inside the action band", async ({ page, context }) => {
      // The press opens a new tab; answered here, so nothing reaches MetaMask's hosts.
      await context.route("https://metamask.io/**", (route) => route.fulfill({ status: 204 }));
      await scriptTable(page);
      await page.goto("/table/1");
      await page.getByTestId("connect-button").click();

      const handoff = page.getByTestId("wallet-handoff");
      const message = handoff.getByText("then reload this page", { exact: false }).last();
      await expect(message).toBeVisible();
      const band = await page.getByTestId("action-band").boundingBox();
      expect(band).not.toBeNull();
      for (const part of [message, ...(await handoff.getByRole("link").all())]) {
        const what = await part.innerText();
        const box = await part.boundingBox();
        expect(box, what).not.toBeNull();
        for (const [outer, where] of [[{ x: 0, y: 0, ...size }, "the window"], [band!, "the action band"]] as const) {
          expect(box!.x, `${what}: left of ${where}`).toBeGreaterThanOrEqual(outer.x - 0.5);
          expect(box!.y, `${what}: above ${where}`).toBeGreaterThanOrEqual(outer.y - 0.5);
          expect(box!.x + box!.width, `${what}: right of ${where}`).toBeLessThanOrEqual(outer.x + outer.width + 0.5);
          expect(box!.y + box!.height, `${what}: below ${where}`).toBeLessThanOrEqual(outer.y + outer.height + 0.5);
        }
      }
      expect(await message.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    });
  });
}

test("the page opened from the MetaMask link signs in without a press", async ({ page }) => {
  // The addresses the page had: the redirect to /welcome drops the query anyway, so the removal has to be seen before it.
  const addresses: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) addresses.push(new URL(frame.url()).pathname + new URL(frame.url()).search);
  });
  await installWallet(page);
  // The server takes 10 sign-in requests a minute, and the specs before this one use them: a refused page is opened again.
  test.setTimeout(test.info().timeout + 90_000);
  // Only the rate limit is waited out: any other refusal fails at once.
  const deadline = Date.now() + 90_000;
  const refused = page.getByTestId("login-error");
  const signedIn = () => new URL(page.url()).pathname === "/welcome";
  for (;;) {
    await page.goto("/login?signin=metamask");
    await expect.poll(async () => signedIn() || (await refused.isVisible())).toBe(true);
    if (signedIn()) break;
    await expect(refused).toContainText("Too many requests", { timeout: 1_000 });
    expect(Date.now(), "still rate limited").toBeLessThan(deadline);
    await page.waitForTimeout(15_000);
  }
  expect(addresses).toContain("/login");
});
