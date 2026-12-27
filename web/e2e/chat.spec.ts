import type { ChatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type Browser, type Page } from "@playwright/test";
import WebSocket from "ws";
import { API_ORIGIN, WEB_ORIGIN, WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

const freshName = (): string => `e2e_${Math.random().toString(36).slice(2, 10)}`;

async function player(browser: Browser, options: Parameters<Browser["newContext"]>[0] = {}): Promise<{ page: Page; name: string }> {
  const page = await (await browser.newContext(options)).newPage();
  const name = freshName();
  await installWallet(page);
  await page.goto("/login");
  await page.getByTestId("login-button").click();
  await page.waitForURL("**/welcome");
  await page.getByTestId("username-input").fill(name);
  await expect(page.getByTestId("username-availability")).toContainText("Available");
  await page.getByTestId("country-select").selectOption("NL");
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname === "/");
  return { page, name };
}

// The harness runs no table service, so the table and its chat room are scripted (the table as in chat-long.spec.ts). Global is
// the real server's: what it sends is passed on to the page. Who may write to a table's room is tested on the server.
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
const TABLE_WORDS = "only for this table";

/** The bridges to the server's channel. A closed browser does not close them, so each test does. */
const bridges: WebSocket[] = [];
test.afterEach(() => {
  for (const bridge of bridges.splice(0)) bridge.close();
});

async function scriptTable(page: Page, seated: string): Promise<void> {
  const seats = [{ seat: 1, username: seated, country: "NL" as const, stack: wei(100), leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false }];
  const state: PublicTableState = { table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats, pending: [], lastResult: null, handsPlayed: 1, hand: null };
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state }));
  });
  await page.route("**/api/chat?table=1", async (route) => {
    const global = (await (await route.fetch({ url: `${WEB_ORIGIN}/api/chat` })).json()) as { data: ChatView };
    const message = { id: 1_000_000, table: 1, username: seated, country: "NL" as const, bot: false, text: TABLE_WORDS, sentAt: new Date().toISOString() };
    await route.fulfill({ json: { success: true, data: { ...global.data, table: 1, messages: [message] } satisfies ChatView } });
  });
  await page.routeWebSocket("**/ws/chat?table=1", (ws) => {
    const server = new WebSocket(`${API_ORIGIN.replace("http", "ws")}/ws/chat`, { origin: WEB_ORIGIN });
    bridges.push(server);
    server.on("message", (data) => ws.send(data.toString()));
  });
}

const SIZES = [
  { name: "phone", options: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  { name: "desktop", options: { viewport: { width: 1440, height: 900 } } },
] as const;
const PICTURES = process.env.TP_CHAT_PICTURES ?? "test-results";

for (const size of SIZES) {
  test(`the Table and Global tabs for a spectator and a seated player, ${size.name}`, async ({ browser }) => {
    const seated = await player(browser, size.options);
    const watcher = await player(browser, size.options);
    for (const { page } of [seated, watcher]) {
      await scriptTable(page, seated.name);
      await page.goto("/table/1");
      await page.getByTestId("open-chat").click();
      await expect(page.getByTestId("chat-panel")).toHaveAttribute("data-live", "true");
      if (size.name === "phone") {
        for (const room of ["table", "global"]) expect((await page.getByTestId(`chat-room-${room}`).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
    }
    await expect(seated.page.getByTestId("chat-room-table")).toHaveAttribute("aria-selected", "true");
    await expect(seated.page.getByTestId("chat-input")).toHaveAttribute("placeholder", "Message the table");
    await expect(watcher.page.getByTestId("chat-room-global")).toHaveAttribute("aria-selected", "true");

    await watcher.page.getByTestId("chat-room-table").click();
    await expect(watcher.page.getByTestId("chat-closed")).toHaveText("Take a seat to write to the table.");
    await expect(watcher.page.getByTestId("chat-input")).toHaveCount(0);
    await expect(watcher.page.getByTestId("chat-message").filter({ hasText: TABLE_WORDS })).toBeVisible();
    await watcher.page.screenshot({ path: `${PICTURES}/${size.name}-table-spectator.png` });

    const words = `to everyone at ${size.name}`;
    await watcher.page.getByTestId("chat-room-global").click();
    await watcher.page.getByTestId("chat-input").fill(words);
    await watcher.page.getByTestId("chat-send").click();
    await expect(watcher.page.getByTestId("chat-message").filter({ hasText: words })).toBeVisible();
    await expect(watcher.page.getByTestId("chat-message").filter({ hasText: TABLE_WORDS })).toHaveCount(0);
    await watcher.page.screenshot({ path: `${PICTURES}/${size.name}-global-spectator.png` });

    await expect(seated.page.getByTestId("chat-message").filter({ hasText: words })).toHaveCount(0);
    await seated.page.screenshot({ path: `${PICTURES}/${size.name}-table-seated.png` });
    await seated.page.getByTestId("chat-room-global").click();
    await expect(seated.page.getByTestId("chat-message").filter({ hasText: words })).toBeVisible();
    await seated.page.screenshot({ path: `${PICTURES}/${size.name}-global-seated.png` });
    // Their channels would count in the next test's "connected".
    for (const { page } of [seated, watcher]) await page.context().close();
  });
}

test("two players and a visitor share one live chat, in the lobby and at a table", async ({ browser, page: visitor }) => {
  const a = await player(browser);
  const b = await player(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
  await visitor.goto("/");
  await a.page.goto("/");
  await b.page.goto("/table/1");
  for (const p of [visitor, a.page]) await p.getByTestId("lobby-chat-open").click();
  await b.page.getByTestId("open-chat").click();
  for (const p of [visitor, a.page, b.page]) await expect(p.getByTestId("chat-panel")).toHaveAttribute("data-live", "true");
  await expect(visitor.getByRole("link", { name: "Sign in to write" })).toBeVisible();
  await expect(visitor.getByTestId("chat-connected")).toContainText("3 connected");

  await a.page.getByTestId("chat-input").fill("hello from the lobby");
  await a.page.getByTestId("chat-send").click();
  await b.page.getByTestId("chat-input").fill("hello from the table");
  await b.page.getByTestId("chat-input").press("Enter");
  for (const p of [visitor, a.page, b.page]) {
    await expect(p.getByTestId("chat-message").filter({ hasText: a.name })).toContainText("hello from the lobby");
    await expect(p.getByTestId("chat-message").filter({ hasText: b.name })).toContainText("hello from the table");
  }
  // The lobby's bar shows the newest message; its badge and the one on the phone felt's Chat button count what was not read.
  await b.page.getByTestId("drawer-close").click();
  await visitor.getByTestId("lobby-chat-close").click();
  await a.page.getByTestId("chat-input").fill("nice hand everyone");
  await a.page.getByTestId("chat-send").click();
  await expect(b.page.getByTestId("open-chat").getByTestId("chat-unread")).toHaveText("1");
  await expect(visitor.getByTestId("lobby-chat-open")).toContainText("nice hand everyone");
  await expect(visitor.getByTestId("chat-unread")).toHaveText("1");
  await b.page.screenshot({ path: "test-results/chat-ticker-phone.png" });
  await visitor.screenshot({ path: "test-results/chat-lobby-bar.png" });
  await visitor.setViewportSize({ width: 390, height: 844 });
  await visitor.screenshot({ path: "test-results/chat-lobby-bar-phone.png" });
  await visitor.getByTestId("lobby-chat-open").click();
  await visitor.screenshot({ path: "test-results/chat-lobby-sheet-phone.png" });
  await b.page.getByTestId("open-chat").tap();
  await expect(b.page.getByTestId("drawer-panel-chat")).toBeVisible();
  await expect(b.page.getByTestId("chat-message").filter({ hasText: "nice hand everyone" })).toBeVisible();
  await expect(b.page.getByTestId("chat-unread")).toHaveCount(0);

  await a.page.reload();
  await a.page.getByTestId("lobby-chat-open").click();
  await expect(a.page.getByTestId("chat-message").filter({ hasText: b.name })).toContainText("hello from the table");

  // On the phone the sheet holds the whole chat: nothing sideways, and the field and its button are on the screen.
  const send = await b.page.getByTestId("chat-send").boundingBox();
  expect((send?.x ?? 0) + (send?.width ?? 999)).toBeLessThanOrEqual(390);
  expect((send?.y ?? 0) + (send?.height ?? 999)).toBeLessThanOrEqual(844);
  // The chat stands alone; its head leads to the menu, which holds no chat.
  await expect(b.page.getByTestId("table-drawer").getByRole("tablist", { name: "Table drawer" })).toHaveCount(0);
  await b.page.getByTestId("drawer-menu").tap();
  const tabs = await b.page.getByTestId("table-drawer").getByRole("tablist", { name: "Table drawer" }).getByRole("tab").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
  const swap = await b.page.getByTestId("drawer-chat").boundingBox();
  expect(tabs).toHaveLength(4);
  // The row of tabs may scroll; it ends before the two buttons.
  const row = await b.page.getByTestId("table-drawer").getByRole("tablist", { name: "Table drawer" }).boundingBox();
  expect((row?.x ?? 0) + (row?.width ?? 999)).toBeLessThanOrEqual(swap?.x ?? 0);
  await b.page.getByTestId("drawer-chat").tap();
  expect(await b.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await b.page.screenshot({ path: "test-results/chat-table-phone.png" });
  await a.page.screenshot({ path: "test-results/chat-lobby.png" });
});
