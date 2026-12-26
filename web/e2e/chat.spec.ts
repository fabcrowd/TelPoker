import { expect, test, type Browser, type Page } from "@playwright/test";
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
  const tabs = await b.page.getByTestId("table-drawer").getByRole("tab").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
  const close = await b.page.getByTestId("drawer-close").boundingBox();
  expect(tabs).toHaveLength(5);
  expect(Math.max(...tabs.map(([, right]) => right ?? 0))).toBeLessThanOrEqual(close?.x ?? 0);
  expect(await b.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await b.page.screenshot({ path: "test-results/chat-table-phone.png" });
  await a.page.screenshot({ path: "test-results/chat-lobby.png" });
});
