// The table page on a phone, upright and on its side: the sign-in step stays off the felt, the action band is only as tall as
// what it holds, and in landscape the felt takes most of the screen. Boxes are measured; the shell clips, so nothing ever scrolls.
import type { PublicSeatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { installWallet } from "./wallet";

interface Size {
  width: number;
  height: number;
}
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PORTRAIT: Size[] = [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 360, height: 640 }, { width: 320, height: 568 }];
const LANDSCAPE: Size[] = [{ width: 956, height: 440 }, { width: 932, height: 430 }, { width: 844, height: 390 }, { width: 812, height: 375 }, { width: 740, height: 360 }, { width: 667, height: 375 }];
const MIN_HIT_PX = 44;
const TOLERANCE_PX = 0.5;
/** A spectator's band holds one or two lines, or a line and the sign-in button. */
const SPECTATOR_BAND_MAX_PX = 96;
/** The felt's least share of the screen's height, per orientation. */
const PORTRAIT_FELT_MIN = 0.55;
const LANDSCAPE_FELT_MIN = 0.55;
const NARROW_FELT_MIN = 0.45;
/** Set to a folder to keep a screenshot of every state at every size. */
const SHOTS = process.env.TABLE_SHOTS;

// The harness runs no table service, so the game channel is scripted (as in chat-long.spec.ts) to draw the felt, seats and band.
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
const NAMES = ["ann", "bob", "cy", "dee", "eve", "fay"];
const seatsFor = (me: string | null): PublicSeatView[] =>
  NAMES.map((name, seat) => ({ seat, username: seat === 0 && me !== null ? me : name, country: "NL", stack: wei(1000), leaving: false, inHand: true, folded: false, allIn: false, streetBet: wei(4), committed: wei(4), bot: false }));
const stateFor = (me: string | null, turnSeat: number): PublicTableState => ({
  table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: seatsFor(me), pending: [], lastResult: null, handsPlayed: 1,
  hand: {
    handId: "77", stage: "betting", buttonSeat: 1, street: 1, board: [0, 14, 28], pot: wei(24), betToMatch: wei(8), actions: [],
    turn: { seat: turnSeat, seq: 3, legal: { fold: true, check: false, call: wei(4), raiseMin: wei(16), raiseMax: wei(1000) }, deadlineMs: Date.now() + 10 * 60 * 1000 },
  },
});

/** Scripts the game channel; the returned function sends a new state. */
async function scriptTable(page: Page, first: PublicTableState | null): Promise<(state: PublicTableState) => void> {
  // The page reconnects once its session has loaded, so a new channel starts from the newest state.
  let latest = first;
  let send: (state: PublicTableState | null) => void = () => undefined;
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    send = (state) => {
      if (state === null) return;
      ws.send(JSON.stringify({ type: "state", state }));
      // The viewer in seat 0 is dealt two aces, so the column has a hand name to hold.
      if (state.seats[0]?.username !== NAMES[0]) ws.send(JSON.stringify({ type: "hole", table: 1, handId: "77", seat: 0, cards: [12, 25], salt: `0x${"11".repeat(32)}` }));
    };
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    send(latest);
  });
  return (state) => {
    latest = state;
    send(state);
  };
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `${selector} is drawn`).not.toBeNull();
  return box as Box;
}
const overlap = (a: Box, b: Box): number => Math.min(Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const inside = (box: Box, size: Size): boolean => box.x >= -TOLERANCE_PX && box.y >= -TOLERANCE_PX && box.x + box.width <= size.width + TOLERANCE_PX && box.y + box.height <= size.height + TOLERANCE_PX;

const FELT = '[data-testid="stage"] .tp-felt';
const BAND = '[data-testid="action-band"]';

/** Resizes, then waits until the stage has been scaled to its new room (an effect does that a moment later). */
async function resize(page: Page, size: Size): Promise<void> {
  await page.setViewportSize(size);
  await expect(page.getByTestId("seat-1-plate")).toBeVisible();
  let last = "";
  await expect
    .poll(async () => {
      const [stage, view] = [await boxOf(page, '[data-testid="stage"]'), await boxOf(page, '[data-testid="table-view"]')];
      const now = JSON.stringify([stage, view]);
      // Two equal readings are not enough: on a slow run both can come before the rescale, so the stage must also fill its new room.
      const spare = Math.min(view.width - stage.width, view.height - stage.height);
      const settled = now === last && Math.abs(spare) <= 1;
      last = now;
      return settled;
    }, { intervals: [150] })
    .toBe(true);
}

const shot = async (page: Page, name: string, size: Size): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${size.width}x${size.height}.png` });
};

/** Every seat plate is on the screen and no two plates, and no plate and the pot, share space. */
async function expectSeatsClear(page: Page, size: Size): Promise<void> {
  const plates = await Promise.all(NAMES.map((_, seat) => boxOf(page, `[data-testid="seat-${seat}-plate"]`)));
  plates.forEach((plate, seat) => expect.soft(inside(plate, size), `seat ${seat} is on the screen ${JSON.stringify(plate)}`).toBe(true));
  const parts = [...plates, await boxOf(page, '[data-testid="pot"]'), await boxOf(page, '[data-testid="board"]')];
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b, k) => expect.soft(overlap(a, b), `part ${i} and part ${i + 1 + k} at ${size.width}x${size.height}`).toBeLessThanOrEqual(TOLERANCE_PX)));
}

async function expectFelt(page: Page, size: Size): Promise<void> {
  const felt = await boxOf(page, FELT);
  const landscape = size.width > size.height;
  const where = `felt ${Math.round(felt.width)}x${Math.round(felt.height)} at ${size.width}x${size.height}`;
  // A 320 px window is width-limited: the felt cannot be taller than its 476:288 shape allows under the top bar.
  const portraitMin = size.width < 360 ? NARROW_FELT_MIN : PORTRAIT_FELT_MIN;
  expect.soft(felt.height / size.height, where).toBeGreaterThanOrEqual(landscape ? LANDSCAPE_FELT_MIN : portraitMin);
  if (landscape) expect.soft(felt.width / size.width, where).toBeGreaterThan(0.5);
  console.log(`${where}, band ${Math.round((await boxOf(page, BAND)).height)} px high`);
}

test("signed out: the sign-in step is off the felt and the band is as tall as its content", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  await scriptTable(page, stateFor(null, 1));
  await page.goto("/table/1");
  const button = page.getByTestId("connect-button");
  await expect(button).toBeVisible();
  for (const size of [...PORTRAIT, ...LANDSCAPE]) {
    await resize(page, size);
    await shot(page, "signed-out", size);
    const where = `at ${size.width}x${size.height}`;
    // The card is the button's parent: the step's text and links come with it.
    const card = await boxOf(page, '[data-testid="connect-button"] >> xpath=..');
    const felt = await boxOf(page, FELT);
    console.log(`card ${JSON.stringify(card)} felt ${JSON.stringify(felt)} ${where}`);
    expect.soft(overlap(card, felt), `the sign-in card covers the felt ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
    const tap = (await button.boundingBox()) as Box;
    expect.soft(inside(tap, size), `the sign-in button is on screen ${where}`).toBe(true);
    expect.soft(tap.height, `the sign-in button's height ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX);
    if (size.height > size.width) expect.soft((await boxOf(page, BAND)).height, `band height ${where}`).toBeLessThanOrEqual(SPECTATOR_BAND_MAX_PX);
    await expectFelt(page, size);
    await expectSeatsClear(page, size);
  }
  await context.close();
});

test.describe("signed in", () => {
  let context: BrowserContext;
  let page: Page;
  const me = `e2e_${Math.random().toString(36).slice(2, 10)}`;
  let push: (state: PublicTableState) => void;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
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
    push = await scriptTable(page, stateFor(null, 1));
  });

  test.afterAll(async () => {
    await context?.close();
  });

  test("a spectator's band is as tall as its content", async () => {
    await page.goto("/table/1");
    for (const size of [...PORTRAIT, ...LANDSCAPE]) {
      await resize(page, size);
      await shot(page, "spectator", size);
      if (size.height > size.width) expect.soft((await boxOf(page, BAND)).height, `band height at ${size.width}x${size.height}`).toBeLessThanOrEqual(SPECTATOR_BAND_MAX_PX);
      await expectFelt(page, size);
      await expectSeatsClear(page, size);
    }
  });

  test("a seated player has every action control on screen, and the felt does not move with the turn", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const size of [...PORTRAIT, ...LANDSCAPE]) {
      const where = `at ${size.width}x${size.height}`;
      push(stateFor(me, 0));
      await resize(page, size);
      await expect(page.getByTestId("action-bar")).toBeVisible();
      await shot(page, "my-turn", size);
      const controls = page.locator('[data-testid="action-bar"] button, [data-testid="action-bar"] input:not([type="range"]), [data-testid="action-bar"] .tp-slider').filter({ visible: true });
      for (const control of await controls.all()) {
        // Upright, the presets may scroll sideways in their own row; on its side every control is in view at once.
        const preset = size.height > size.width && (await control.evaluate((e) => e.classList.contains("tp-preset")));
        const box = (await control.boundingBox()) as Box;
        const name = (await control.getAttribute("data-testid")) ?? (await control.getAttribute("aria-label")) ?? "control";
        expect.soft(Math.min(box.width, box.height), `${name} hit area ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
        if (preset) expect.soft(box.y + box.height <= size.height && box.y >= 0, `${name} height on screen ${where}`).toBe(true);
        else expect.soft(inside(box, size), `${name} on screen ${where} ${JSON.stringify(box)}`).toBe(true);
      }
      if (size.width > size.height) {
        const whole = await page.getByTestId("own-hand-name").evaluate((e) => e.scrollWidth <= e.clientWidth);
        expect.soft(whole, `the hand's name is not cut ${where}`).toBe(true);
      }
      // Upright, the seated band keeps its fixed height; only on its side is a felt share asked of it.
      if (size.width > size.height) await expectFelt(page, size);
      await expectSeatsClear(page, size);
      const turn = [await boxOf(page, FELT), await boxOf(page, BAND)];
      push(stateFor(me, 2));
      await expect(page.getByTestId("action-bar")).toHaveCount(0);
      await shot(page, "waiting", size);
      const waiting = [await boxOf(page, FELT), await boxOf(page, BAND)];
      expect.soft(waiting, `felt and band stay put between turns ${where}`).toEqual(turn);
    }
  });

  // The wallet of this harness is never on the table's network.
  test("a seated player on the wrong network has the switch button on their turn and off it", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const [turnSeat, size] of [[0, PORTRAIT[0]!], [0, PORTRAIT[2]!], [2, PORTRAIT[0]!], [0, LANDSCAPE[0]!]] as const) {
      push(stateFor(me, turnSeat));
      await resize(page, size);
      const where = `seat ${turnSeat} to act at ${size.width}x${size.height}`;
      await shot(page, turnSeat === 0 ? "seated-wrong-network-my-turn" : "seated-wrong-network-waiting", size);
      await expect.soft(page.getByTestId("switch-network"), `switch button, ${where}`).toBeInViewport({ ratio: 1, timeout: 2000 });
    }
  });

  test("a seat held for a viewer on the wrong network shows both the hold and the switch button", async () => {
    await page.goto("/table/1");
    const held: PublicTableState = { ...stateFor(null, 1), seats: seatsFor(null).filter((s) => s.seat !== 2), holds: [{ seat: 2, username: me, untilMs: Date.now() + 10 * 60 * 1000, claim: true }] };
    push(held);
    for (const size of [PORTRAIT[0]!, PORTRAIT[2]!]) {
      await page.setViewportSize(size);
      await shot(page, "held-seat-wrong-network", size);
      await expect.soft(page.getByTestId("seat-claim-status"), `the hold at ${size.width}x${size.height}`).toBeInViewport({ timeout: 2000 });
      await expect.soft(page.getByTestId("switch-network"), `switch button beside the hold at ${size.width}x${size.height}`).toBeInViewport({ ratio: 1, timeout: 2000 });
    }
  });

  test("the Votes tab offers a vote to add a bot with a full-size button", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    push({ ...stateFor(me, 0), bots: { max: 5, wanted: 2, seats: [] }, votes: { open: null, last: null, blinds: "open", nextBlinds: { smallBlind: wei(2), bigBlind: wei(4) }, botsOut: [] } });
    const size = PORTRAIT[3]!;
    await page.setViewportSize(size);
    await page.locator('button[aria-label="Table menu"]').click();
    await page.getByTestId("drawer-tab-votes").click();
    const button = page.getByTestId("start-add-bot-vote");
    await button.scrollIntoViewIfNeeded();
    await shot(page, "add-bot-vote", size);
    const box = (await button.boundingBox()) as Box;
    expect(box.height).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + TOLERANCE_PX);
  });

  test("sideways, Fold, Call and Raise are on screen with and without a vote", async () => {
    await page.goto("/table/1");
    const vote: NonNullable<PublicTableState["votes"]> = {
      open: { id: "v1", motion: { kind: "raiseBlinds" }, bot: null, startedBy: "bob", voters: [me, "bob", "cy"], yes: ["bob"], no: [], needed: 2, endsAtMs: Date.now() + 30_000 },
      last: null, blinds: "open", nextBlinds: { smallBlind: wei(2), bigBlind: wei(4) }, botsOut: [],
    };
    for (const size of [...LANDSCAPE, { width: 568, height: 320 }]) {
      for (const voting of [false, true]) {
        push({ ...stateFor(me, 0), ...(voting ? { votes: vote } : {}) });
        await page.setViewportSize(size);
        await resize(page, size);
        await expect(page.getByTestId("vote-bar")).toHaveCount(voting ? 1 : 0);
        const where = `at ${size.width}x${size.height}${voting ? " with a vote" : ""}`;
        await shot(page, voting ? "vote-my-turn" : "sideways-my-turn", size);
        const boxes: string[] = [];
        for (const id of ["act-fold", "act-call", "act-raise"]) {
          // Its box on the screen, and whether a tap at its middle and just inside its lower edge reaches it (nothing clips or covers it).
          const seen = await page.getByTestId(id).evaluate((e) => {
            const r = e.getBoundingClientRect();
            const hits = [r.y + r.height / 2, r.bottom - 2].every((y) => e.contains(document.elementFromPoint(r.x + r.width / 2, y)));
            return { x: r.x, y: r.y, width: r.width, height: r.height, hits };
          });
          boxes.push(`${id} ${Math.round(seen.x)},${Math.round(seen.y)} ${Math.round(seen.width)}x${Math.round(seen.height)}`);
          expect.soft(inside(seen, size) && seen.hits, `${id} on screen ${where} ${JSON.stringify(seen)}`).toBe(true);
          expect.soft(Math.min(seen.width, seen.height), `${id} hit area ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
        }
        const hidden = await page.getByTestId("action-bar").evaluate((e) => [...e.querySelectorAll(".tp-sizing")].reduce((n, s) => n + s.scrollHeight - s.clientHeight, 0));
        console.log(`${where}: ${boxes.join("; ")}; sizing scrolls ${hidden} px`);
        expect.soft(hidden, `no preset is clipped ${where}`).toBeLessThanOrEqual(0);
        const menu = await boxOf(page, 'button[aria-label="Table menu"]');
        const how = page.getByTestId("how-it-works");
        if (await how.isVisible()) {
          const link = (await how.boundingBox()) as Box;
          expect.soft(link.x + link.width, `the top bar's link ends before the menu button ${where}`).toBeLessThanOrEqual(menu.x + TOLERANCE_PX);
        }
      }
    }
  });
});

test("upright, the blinds, the hand fee and the link each take their own taps", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  await scriptTable(page, { ...stateFor(null, 1), rules: { ...rules, handFee: wei(1) } });
  await page.goto("/table/1");
  for (const size of [PORTRAIT[0]!, PORTRAIT[3]!]) {
    await resize(page, size);
    await shot(page, "bar-terms", size);
    for (const selector of ['[data-term="blinds"]', '[data-term="hand-fee"]', '[data-testid="how-it-works"]']) {
      const target = page.locator(selector);
      await expect(target).toBeVisible();
      const hit = await target.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { own: e.contains(at), at: at?.outerHTML.slice(0, 120) ?? "nothing" };
      });
      expect.soft(hit.own, `${selector} takes its taps at ${size.width}x${size.height}, not ${hit.at}`).toBe(true);
    }
  }
  await context.close();
});

test("a player without a username has the step while the table has not loaded", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  await installWallet(page);
  await page.goto("/login");
  await page.getByTestId("login-button").click();
  await page.waitForURL("**/welcome");
  await scriptTable(page, null);
  // The page sends such a player to pick a username at once. A slow network keeps the table page up meanwhile, so hold that request.
  await page.route(/\/welcome\?next=/, () => undefined);
  await page.goto("/table/1");
  await expect(page.getByTestId("table-loading")).toBeVisible();
  await shot(page, "no-username", PORTRAIT[0]!);
  await expect(page.getByTestId("needs-profile")).toBeInViewport({ timeout: 3000 });
  await expect(page.getByRole("link", { name: "Finish setup" })).toBeVisible();
  await context.close();
});
