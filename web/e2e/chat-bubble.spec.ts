// The bubble at a seat on a phone: three lines at most, inside the screen, and never on the viewer's cards, the pot, the board or the
// action controls. The game channel and the chat channel are scripted, so that any seat can speak.
import { type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";
import { WEB_PORT } from "./ports";
import { installWallet } from "./wallet";

const PHONES = [{ width: 390, height: 844 }, { width: 393, height: 675 }, { width: 320, height: 568 }] as const;
const TEXTS = [
  { name: "sentence", text: "that river card was unbelievable, well played all of you, see you next hand" },
  { name: "one-word", text: "W".repeat(200) },
];
const TOLERANCE_PX = 0.5;
/** The bubbles' own sizes: the phones, a small and a middle one more, and a phone on its side. */
const BUBBLE_SIZES = [...PHONES, { width: 360, height: 640 }, { width: 390, height: 664 }, { width: 844, height: 390 }];
const MIN_TEXT_PX = 11;
/** Three lines of the phone bubble's text and its padding, as drawn. */
const MAX_HEIGHT_PX = 62;
const SHOTS = process.env.TABLE_SHOTS;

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

const me = `e2e_${Math.random().toString(36).slice(2, 10)}`;
const names = [me, "bob", "cy", "dee", "eve", "fay"];
const HAND = "1798334590143";
const state = (): PublicTableState => ({
  table: 1, status: "running", haltReason: null, rules, houseBots: 0, pending: [], lastResult: null, handsPlayed: 1,
  seats: names.map((username, seat) => ({ seat, username, country: "NL", stack: wei(1000), leaving: false, inHand: true, folded: false, allIn: false, streetBet: wei(4), committed: wei(4), bot: false })),
  hand: {
    handId: HAND, stage: "betting", buttonSeat: 1, street: 1, board: [0, 14, 28], pot: wei(24), betToMatch: wei(8), actions: [],
    turn: { seat: 0, seq: 3, legal: { fold: true, check: false, call: wei(4), raiseMin: wei(16), raiseMax: wei(1000) }, deadlineMs: Date.now() + 10 * 60 * 1000 },
  },
});

let context: BrowserContext;
let page: Page;
let chat: WebSocketRoute | null = null;
let game: WebSocketRoute | null = null;
/** What the scripted table says when a page connects. */
let shown = (): PublicTableState => state();
let nextId = 1_000_000;

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ viewport: PHONES[0], hasTouch: true });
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
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    game = ws;
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: shown() }));
    ws.send(JSON.stringify({ type: "hole", table: 1, handId: HAND, seat: 0, cards: [12, 25], salt: `0x${"11".repeat(32)}` }));
  });
  await page.routeWebSocket(/\/ws\/chat$/, (ws) => {
    chat = ws;
    ws.onMessage(() => undefined);
  });
});

test.afterAll(async () => {
  await context?.close();
});

const say = (seat: number, text: string): void =>
  chat!.send(JSON.stringify({ type: "message", message: { id: nextId++, username: names[seat], country: "NL", bot: false, text, sentAt: new Date().toISOString() } }));

/** A bubble grows in from a smaller size: boxes are read once that has ended. */
const grown = (): Promise<unknown> => page.evaluate(() => Promise.all([...document.querySelectorAll('[data-testid$="-speech"]')].flatMap((e) => e.getAnimations().map((a) => a.finished))));

for (const phone of BUBBLE_SIZES) {
  test(`a bubble at every seat leaves the cards, the pot, the board and the controls free at ${phone.width}x${phone.height}`, async () => {
    await page.setViewportSize(phone);
    await page.goto("/table/1");
    await expect(page.getByTestId("own-hole")).toBeVisible();
    await expect(page.getByTestId("action-bar")).toBeVisible();
    // This wallet is on another network: an upright phone says so over the felt once it has asked, and the table is smaller from then.
    const upright = phone.height > phone.width;
    if (upright) await expect(page.getByTestId("network-strip")).toBeVisible();
    await expect.poll(() => chat !== null).toBe(true);
    for (const { name, text } of TEXTS) {
      // The history is in by the time a message counts as new.
      await expect(async () => {
        say(1, text);
        await expect(page.getByTestId("seat-1-speech")).toBeVisible({ timeout: 500 });
      }).toPass();
      for (const seat of names.keys()) say(seat, text);
      // The newest always shows; an older one that it would lie on is gone.
      await expect(page.getByTestId("seat-5-speech")).toBeVisible();
      await grown();
      const found = await page.evaluate(() => {
        const box = (e: Element) => e.getBoundingClientRect();
        const taken = [...document.querySelectorAll('[data-testid="own-hole"] [data-card], [data-testid="pot"], [data-testid="board"], [data-testid="action-band"]')];
        return [...document.querySelectorAll<HTMLElement>('[data-testid$="-speech"]')].map((bubble) => {
          const b = box(bubble);
          const span = bubble.firstElementChild as HTMLElement;
          const on = (e: Element) => Math.min(b.right, box(e).right) - Math.max(b.left, box(e).left) > 0.5 && Math.min(b.bottom, box(e).bottom) - Math.max(b.top, box(e).top) > 0.5;
          const seat = bubble.dataset.testid!.split("-")[1]!;
          const others = [...document.querySelectorAll('[data-testid^="seat-"][data-testid$="-plate"], [data-testid$="-speech"]')].filter((e) => e !== bubble && e.getAttribute("data-testid") !== `seat-${seat}-plate`);
          const own = box(document.querySelector(`[data-testid="seat-${seat}-plate"]`)!);
          const [cx, cy, ox, oy] = [b.x + b.width / 2, b.y + b.height / 2, own.x + own.width / 2, own.y + own.height / 2];
          const stage = document.querySelector<HTMLElement>('[data-testid="stage"]')!;
          return {
            drawn: parseFloat(getComputedStyle(bubble).fontSize) * (stage.getBoundingClientRect().width / stage.offsetWidth),
            id: bubble.dataset.testid!,x: b.x, y: b.y, w: b.width, h: b.height, shown: [...span.textContent!].length, clipped: span.scrollHeight > span.clientHeight + 1,
            faces: { bottom: cy < oy, top: cy > oy, left: cx > ox, right: cx < ox }[bubble.dataset.tail as "top"],
            over: [...taken, ...others].filter(on).map((e) => e.getAttribute("data-testid") ?? "own card"),
          };
        });
      });
      console.log(`${phone.width}x${phone.height} ${name}: ${found.map((f) => `${f.id.split("-")[1]}:${Math.round(f.w)}x${Math.round(f.h)} ${f.shown} chars${f.clipped ? " clipped" : ""}`).join(", ")}`);
      console.log(`${phone.width}x${phone.height} ${name}: text ${Math.min(...found.map((f) => f.drawn)).toFixed(1)} px at least, ${found.length} bubbles`);
      for (const f of found) expect.soft(f.drawn, `${f.id}, ${name}: the drawn text size`).toBeGreaterThanOrEqual(MIN_TEXT_PX);
      expect(found.length).toBeGreaterThan(1);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/six-${name}-${phone.width}x${phone.height}-v3.png` });
      for (const f of found) {
        const where = `${f.id}, ${name}`;
        expect.soft(f.faces, `${where} has its tail toward its seat`).toBe(true);
        expect.soft(f.over, `${where} covers nothing that must stay free`).toEqual([]);
        expect.soft(f.x >= -TOLERANCE_PX && f.y >= -TOLERANCE_PX && f.x + f.w <= phone.width + TOLERANCE_PX && f.y + f.h <= phone.height + TOLERANCE_PX, `${where} is on the screen ${JSON.stringify(f)}`).toBe(true);
        expect.soft(f.h, `${where} is three lines at most`).toBeLessThanOrEqual(MAX_HEIGHT_PX);
      }
      // A picture with a left, a top and a right seat speaking: a reload clears the others.
      await page.reload();
      await expect(page.getByTestId("own-hole")).toBeVisible();
      if (upright) await expect(page.getByTestId("network-strip")).toBeVisible();
      await expect(async () => {
        say(2, text);
        await expect(page.getByTestId("seat-2-speech")).toBeVisible({ timeout: 500 });
      }).toPass();
      say(3, text);
      await expect(page.getByTestId("seat-3-speech")).toBeVisible();
      say(5, text);
      await expect(page.getByTestId("seat-5-speech")).toBeVisible();
      await grown();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/bubble-${name}-${phone.width}x${phone.height}.png` });
    }
  });
}

test("during another player's turn the strip names them, and the last action where there is room", async () => {
  try {
    for (const size of [PHONES[1], PHONES[2]]) {
      await page.setViewportSize(size);
      shown = state;
      await page.goto("/table/1");
      await expect(page.getByTestId("action-bar")).toBeVisible();
      // cy is to act on the river, after bob's raise. A socket that connects again is told the same.
      const base = state();
      const hand = base.hand!;
      shown = () => ({ ...base, hand: { ...hand, board: [0, 14, 28, 42, 51], actions: [{ seq: 3, seat: 1, street: 1, kind: "raise", amount: wei(12), to: wei(12) }], turn: { ...hand.turn!, seat: 2, seq: 4 } } });
      game!.send(JSON.stringify({ type: "state", state: shown() }));
      await page.getByTestId("open-chat").click();
      const line = page.getByTestId("drawer-action");
      await expect(line).toContainText("cy's turn");
      await expect(page.getByTestId("drawer-strip").getByRole("img")).toHaveCount(5);
      if (size.width >= 393) await expect(line).toContainText(/bob Raise to 120,000 · cy's turn/);
      else await expect(line).toHaveText("cy's turn");
      // The turn is drawn whole inside the strip.
      const [strip, turn] = await Promise.all([page.getByTestId("drawer-strip").boundingBox(), line.getByText("cy", { exact: true }).boundingBox()]);
      expect(turn!.y + turn!.height).toBeLessThanOrEqual(strip!.y + strip!.height + TOLERANCE_PX);
      expect(turn!.x + turn!.width).toBeLessThanOrEqual(size.width);
      // The warning about the key is on the screen, uncovered.
      const rule = page.getByText("Never share a key or talk about a live hand.");
      await expect(rule).toBeInViewport({ ratio: 1 });
      expect(await rule.evaluate((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + 4, r.y + r.height / 2)); })).toBe(true);
      if (SHOTS && size.width === 393) await page.screenshot({ path: `${SHOTS}/strip-other-turn-v4.png` });
      // Still so after the picture was taken.
      await expect(line).toContainText("cy's turn");
      await expect(page.getByTestId("drawer-strip").getByRole("img")).toHaveCount(5);
      await page.getByTestId("drawer-close").click();
    }
  } finally {
    shown = state;
    await page.setViewportSize(PHONES[0]);
  }
});

/** A vote on the blinds that waits for the viewer. */
const voting = (): PublicTableState => ({
  ...state(),
  votes: { open: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, startedBy: "bob", voters: [me, "bob"], yes: ["bob"], no: [], needed: 2, endsAtMs: Date.now() + 600_000 }, last: null, blinds: "open", nextBlinds: { smallBlind: wei(2), bigBlind: wei(4) }, botsOut: [] },
});

for (const size of [PHONES[1], { width: 390, height: 664 }, PHONES[2]]) {
  test(`a vote that waits is marked, and its notice, the strip and the open sheet lie apart, at ${size.width}x${size.height}`, async () => {
    const picture = async (name: string): Promise<void> => {
      await page.waitForTimeout(400);
      if (SHOTS && size.width === 393) await page.screenshot({ path: `${SHOTS}/${name}-r2.png` });
    };
    try {
      await page.setViewportSize(size);
      shown = state;
      await page.goto("/table/1");
      await expect(page.getByTestId("network-strip")).toBeVisible();
      await page.getByTestId("open-chat").click();
      await expect(page.getByTestId("chat-input")).toBeInViewport({ ratio: 1 });
      await picture("chat-my-turn");
      await page.getByTestId("drawer-close").click();

      shown = voting;
      game!.send(JSON.stringify({ type: "state", state: voting() }));
      const bar = page.getByTestId("vote-bar");
      await expect(bar).toBeVisible();
      const menu = page.getByTestId("toggle-drawer");
      const marked = (e: Element): boolean => getComputedStyle(e).backgroundImage.includes("radial-gradient");
      expect(await menu.evaluate(marked)).toBe(true);
      await menu.click();
      await expect(page.getByTestId("votes-badge")).toBeVisible();
      await page.getByTestId("drawer-tab-votes").click();
      const [notice, sheet, strip] = await Promise.all([bar, page.getByTestId("table-drawer"), page.getByTestId("drawer-strip")].map(async (l) => (await l.boundingBox())!));
      expect(notice!.y + notice!.height, "the notice ends over the sheet").toBeLessThanOrEqual(sheet!.y + TOLERANCE_PX);
      expect(strip!.y + strip!.height).toBeLessThanOrEqual(sheet!.y + sheet!.height + TOLERANCE_PX);
      for (const id of ["vote-yes", "vote-no"]) await page.getByTestId(id).click({ trial: true, timeout: 5000 });
      const tops = await page.locator('[data-testid="own-hole"] [data-card] .rk').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
      console.log(`${size.width}x${size.height} vote: notice to ${Math.round(notice!.y + notice!.height)}, sheet ${Math.round(sheet!.y)}-${Math.round(sheet!.y + sheet!.height)}, own ranks from ${Math.round(Math.min(...tops))}`);
      expect(Math.min(...tops), "rank and suit under the sheet").toBeGreaterThanOrEqual(sheet!.y + sheet!.height - TOLERANCE_PX);
      await picture("menu-vote-waiting");
      // The chat keeps the mark on the button that leads back to the menu.
      await page.getByTestId("drawer-chat").click();
      expect(await page.getByTestId("drawer-menu").evaluate(marked)).toBe(true);
      await page.getByTestId("drawer-close").click();

      shown = state;
      await page.reload();
      await expect(page.getByTestId("network-strip")).toBeVisible();
      await expect(async () => {
        say(2, TEXTS[0]!.text);
        await expect(page.getByTestId("seat-2-speech")).toBeVisible({ timeout: 500 });
      }).toPass();
      say(3, "nice hand, well played");
      say(5, "that river card was unbelievable");
      for (const seat of [2, 3, 5]) await expect(page.getByTestId(`seat-${seat}-speech`)).toBeVisible();
      await grown();
      await picture("three-bubbles");
    } finally {
      shown = state;
      await page.setViewportSize(PHONES[0]);
    }
  });
}

for (const size of [PHONES[1], { width: 390, height: 664 }, PHONES[2], { width: 1440, height: 900 }]) {
  test(`on my turn the chat opens alone and so does the menu, with the controls free, at ${size.width}x${size.height}`, async () => {
    await page.setViewportSize(size);
    await page.goto("/table/1");
    await expect(page.getByTestId("action-bar")).toBeVisible();
    if (size.width < 900) await expect(page.getByTestId("network-strip")).toBeVisible();
    const drawer = page.getByTestId("table-drawer");
    const controlsFree = async (): Promise<void> => {
      for (const id of ["act-fold", "act-call"]) await page.getByTestId(id).click({ trial: true, timeout: 5000 });
    };
    const picture = async (name: string): Promise<void> => {
      await page.waitForTimeout(400);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/alone-${name}-${size.width}x${size.height}-v2.png` });
    };
    /** The strip at the sheet's lower edge, and the viewer's own cards under the sheet: their rank and suit are at the top. */
    const stripAndCards = async (name: string): Promise<void> => {
      const strip = page.getByTestId("drawer-strip");
      if (size.width >= 900) return expect(strip).toHaveCount(0);
      // Not quite 1: WebKit rounds the sheet's fractional height and reports a fraction of a pixel cut off.
      await expect(strip).toBeInViewport({ ratio: 0.99 });
      await expect(strip).toContainText("Pot 240,000");
      await expect(strip).toContainText("Your turn");
      await expect(strip.getByRole("img")).toHaveCount(3);
      await expect(strip.locator("button, a, input")).toHaveCount(0);
      const [sheet, at] = [(await drawer.boundingBox())!, (await strip.boundingBox())!];
      expect.soft(Math.abs(at.y + at.height - (sheet.y + sheet.height)), `${name}: the strip is the sheet's lower edge`).toBeLessThanOrEqual(1);
      expect.soft(at.height).toBeLessThanOrEqual(37);
      const tops = await page.locator('[data-testid="own-hole"] [data-card] .rk').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
      expect(tops).toHaveLength(2);
      console.log(`${size.width}x${size.height} ${name}: sheet ${Math.round(sheet.y)}-${Math.round(sheet.y + sheet.height)}, own ranks from ${Math.round(Math.min(...tops))}`);
      expect.soft(Math.min(...tops), `${name}: rank and suit under the sheet`).toBeGreaterThanOrEqual(sheet.y + sheet.height - TOLERANCE_PX);
    };

    await page.getByTestId("open-chat").click();
    await expect(page.getByTestId("chat-input")).toBeInViewport({ ratio: 1 });
    await expect(drawer.getByRole("tablist", { name: "Table drawer" })).toHaveCount(0);
    await page.getByTestId("chat-input").fill("half a line");
    say(1, "nice hand, well played");
    await expect(page.getByTestId("chat-message").filter({ hasText: "nice hand, well played" }).last()).toBeInViewport();
    await controlsFree();
    await stripAndCards("chat");
    await expect(page.getByTestId("chat-input")).toBeInViewport({ ratio: 1 });
    await page.getByTestId("chat-input").click({ trial: true });
    await picture("chat");
    const chatSheet = (await drawer.boundingBox())!;

    // The other one takes its place: by the sheet's own button on a phone, by the bar's on a desktop.
    await page.getByTestId(size.width < 900 ? "drawer-menu" : "toggle-drawer").click();
    await expect(drawer.getByRole("tablist", { name: "Table drawer" })).toBeVisible();
    await expect(page.getByTestId("drawer-tab-chat")).toHaveCount(0);
    await expect(page.getByTestId("drawer-panel-chat")).toBeHidden();
    await controlsFree();
    await stripAndCards("menu");
    // The deposit is gold in a phone's cashier, and Call stays blue.
    if (size.width < 900) {
      await page.getByTestId("drawer-tab-cashier").click();
      const add = page.getByTestId("add-tel-button");
      if ((await add.count()) === 1) expect(await add.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(await page.getByTestId("act-call").evaluate((e) => getComputedStyle(e).backgroundColor));
      await add.scrollIntoViewIfNeeded();
    }
    await picture("menu");
    const menuSheet = (await drawer.boundingBox())!;
    if (size.width < 900) {
      for (const sheet of [chatSheet, menuSheet]) expect(sheet.y + sheet.height).toBeLessThanOrEqual(size.height * 0.55 + TOLERANCE_PX);
    }

    await page.getByTestId(size.width < 900 ? "drawer-chat" : "open-chat").click();
    await expect(page.getByTestId("chat-input")).toHaveValue("half a line");
    await page.getByTestId("chat-input").focus();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId("open-chat")).toBeFocused();
  });
}
