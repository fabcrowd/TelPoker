// A chat message of the server's maximum length on a phone's table page. Boxes are measured, not the document's scrollWidth:
// the table shell clips what sticks out, so a stretched column never makes the page scroll.
import { CHAT_MAX_LENGTH, type PublicSeatView, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

const PHONES = [{ width: 390, height: 844 }, { width: 320, height: 568 }] as const;
const EDGE_TOLERANCE_PX = 0.5;

const atMaxLength = (part: string): string => [...part.repeat(CHAT_MAX_LENGTH)].slice(0, CHAT_MAX_LENGTH).join("");
const MESSAGES = [
  { name: "unbroken letters", text: atMaxLength("W") },
  { name: "a sentence", text: atMaxLength("that river card was unbelievable, well played all of you ").replace(/ $/, ".") },
  { name: "emoji", text: atMaxLength("\u{1F600}") },
];

// The harness runs no table service, so the game channel is scripted (as in table-cards.spec.ts) to draw the felt, seats and band.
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
const seats: PublicSeatView[] = ["ann", "bob", "cy", "dee", "eve", "fay"].map((username, seat) => (
  { seat, username, country: "NL", stack: wei(100), leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false }
));
const STATE: PublicTableState = { table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats, pending: [], lastResult: null, handsPlayed: 1, hand: null };

async function scriptTable(page: Page): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: STATE }));
  });
}

let context: BrowserContext;
let writer: Page;

// One sign-in for all three messages: the server takes only ten a minute from one address, and every spec shares it.
test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: PHONES[0], hasTouch: true });
  writer = await context.newPage();
  await installWallet(writer);
  await writer.goto("/login");
  await writer.getByTestId("login-button").click();
  await writer.waitForURL("**/welcome");
  await writer.getByTestId("username-input").fill(`e2e_${Math.random().toString(36).slice(2, 10)}`);
  await expect(writer.getByTestId("username-availability")).toContainText("Available");
  await writer.getByTestId("country-select").selectOption("NL");
  await writer.getByTestId("welcome-submit").click();
  await writer.waitForURL((url) => url.pathname === "/");
  await scriptTable(writer);
});

test.afterAll(async () => {
  await context?.close();
});

async function expectAcross(target: Locator, width: number, what: string): Promise<void> {
  const box = await target.boundingBox();
  expect(box, `${what} is drawn`).not.toBeNull();
  const { x, width: w } = box as { x: number; width: number };
  expect.soft(w, `${what} is no wider than the screen`).toBeLessThanOrEqual(width + EDGE_TOLERANCE_PX);
  expect.soft(x, `${what} starts on the screen`).toBeGreaterThanOrEqual(-EDGE_TOLERANCE_PX);
  expect.soft(x + w, `${what} ends on the screen`).toBeLessThanOrEqual(width + EDGE_TOLERANCE_PX);
}

for (const message of MESSAGES) {
  test(`the phone table stays on screen with the longest message: ${message.name}`, async () => {
    await writer.setViewportSize(PHONES[0]);
    await writer.goto("/table/1");
    const status = await writer.evaluate(async (text) => (await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) })).status, message.text);
    expect(status).toBeLessThan(300);
    // Upright, the newest message has no line above the felt: it is read in the chat the felt's Chat button opens.
    const sent = writer.getByTestId("chat-message").filter({ hasText: [...message.text].slice(0, 12).join("") }).last();
    for (const phone of PHONES) {
      await writer.setViewportSize(phone);
      await writer.getByTestId("open-chat").tap();
      await expect(sent).toBeVisible();
      await expectAcross(sent, phone.width, `the message at ${phone.width} px`);
      await writer.getByTestId("drawer-close").tap();
      await expect(writer.getByTestId("drawer-panel-chat")).toBeHidden();
      await expect(writer.getByTestId("seat-1-plate")).toBeVisible();
      // The stage is scaled to its room in an effect, a moment after the window changes size.
      await expect
        .poll(async () => {
          const [stage, room] = await Promise.all([writer.getByTestId("stage").boundingBox(), writer.getByTestId("table-view").boundingBox()]);
          return stage !== null && room !== null && stage.width <= room.width + EDGE_TOLERANCE_PX;
        })
        .toBe(true);
      for (const id of ["table-main", "table-view", "stage", "action-band"]) {
        await expectAcross(writer.getByTestId(id), phone.width, `${id} at ${phone.width} px`);
      }
      for (const { seat } of seats) await expectAcross(writer.getByTestId(`seat-${seat}-plate`), phone.width, `seat ${seat} at ${phone.width} px`);
      expect(await writer.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${phone.width} px`).toBeLessThanOrEqual(phone.width);
    }
  });
}
