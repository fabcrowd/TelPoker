// The table page on a phone, upright and on its side: the sign-in step stays off the felt, the action band is only as tall as
// what it holds, and in landscape the felt takes most of the screen. Boxes are measured; the shell clips, so nothing ever scrolls.
import { ADIRI_PRESET_ENV, handLedgerAbi, loadTelcoinNetwork, type PublicSeatView, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, encodePacked, keccak256, toFunctionSelector, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { installWallet, type TestWallet } from "./wallet";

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

// 393 x 675 is what an iPhone's Chrome really shows of its page.
const PORTRAIT: Size[] = [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 360, height: 640 }, { width: 320, height: 568 }, { width: 393, height: 675 }];
const LANDSCAPE: Size[] = [{ width: 956, height: 440 }, { width: 932, height: 430 }, { width: 844, height: 390 }, { width: 812, height: 375 }, { width: 740, height: 360 }, { width: 667, height: 375 }];
const MIN_HIT_PX = 44;
const TOLERANCE_PX = 0.5;
/** A spectator's band holds one or two lines, or a line and the sign-in button. */
const SPECTATOR_BAND_MAX_PX = 96;
/** A signed-out watcher's band on an upright phone also holds three lines of the hand log. */
const WATCHER_BAND_MAX_PX = 150;
const WATCH_LOG_MAX_PX = 72;
const BRASS = "rgb(233, 180, 76)";
/** An upright phone's control block on the player's turn (no safe-area inset in this browser). */
const CONTROLS_MAX_PX = 170;
/** An upright phone's table is an oval: this much taller than wide, at the least. */
const OVAL_MIN_RATIO = 1.25;
/** An upright phone's top bar, and the strip a seated player on another network has under it. */
const CHROME_MAX_PX = 75;
const STRIP_MAX_PX = 56;
const MIN_TEXT_PX = 11;
const WAIT_GAP_MAX_PX = 12;
/** The table's name (16 px) over one line of stakes (13 px). */
const TITLE_BLOCK_MAX_PX = 32;
/** The check mark stands this close to the viewer's cards at most. */
const MARK_GAP_MAX_PX = 16;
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
/** Real hand numbers have 13 digits. */
const HAND = "1798334590143";
const HAND_WORDS = "Hand 1,798,334,590,143";
const stateFor = (me: string | null, turnSeat: number): PublicTableState => ({
  table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats: seatsFor(me), pending: [], lastResult: null, handsPlayed: 1,
  hand: {
    handId: HAND, stage: "betting", buttonSeat: 1, street: 1, board: [0, 14, 28], pot: wei(24), betToMatch: wei(8), actions: [],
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
      if (state.seats[0]?.username !== NAMES[0]) ws.send(JSON.stringify({ type: "hole", table: 1, handId: HAND, seat: 0, cards: [12, 25], salt: `0x${"11".repeat(32)}` }));
    };
    // Answered pings keep one channel: a new one deals the cards again, and their chain check would start over every twenty seconds.
    ws.onMessage((message) => {
      if (String(message).includes('"ping"')) ws.send(JSON.stringify({ type: "pong" }));
    });
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    send(latest);
  });
  return (state) => {
    latest = state;
    send(state);
  };
}

/** Scripts the chain's public endpoint so that the viewer's two aces match the commitment posted for seat 0, or so that none is found. */
async function scriptCommitment(page: Page, found = true): Promise<() => Promise<void>> {
  const zero: Hex = `0x${"0".repeat(64)}`;
  const posted = keccak256(encodePacked(["uint64", "uint8", "uint8", "uint8", "bytes32"], [BigInt(HAND), 0, 12, 25, `0x${"11".repeat(32)}`]));
  const meta = encodeFunctionResult({ abi: handLedgerAbi, functionName: "handMeta", result: [zero, 0n, 1, 1, 0, 0n, 0, [0, 1, 2, 3, 4, 5], [], []] });
  const log = {
    topics: encodeEventTopics({ abi: handLedgerAbi, eventName: "StreetDealt", args: { handId: BigInt(HAND) } }),
    data: encodeAbiParameters([{ type: "uint8" }, { type: "bytes" }], [0, encodeAbiParameters([{ type: "bytes32[]" }], [[posted]])]),
  };
  type Call = { id: number; method: string; params?: { data?: string }[] };
  const answer = ({ id, method, params }: Call) => {
    const result = method === "eth_getLogs" ? (found ? [log] : [])
      : method === "eth_getCode" ? "0x01"
      : method === "eth_blockNumber" || method === "eth_getBalance" ? "0x1"
      : params?.[0]?.data?.startsWith(toFunctionSelector("handMeta(uint64)")) ? meta : `0x${"0".repeat(128)}`;
    return { jsonrpc: "2.0", id, result };
  };
  const url = `${loadTelcoinNetwork(ADIRI_PRESET_ENV).rpcUrls[0]}/**`;
  await page.route(url, (route) => {
    const body = route.request().postDataJSON() as Call | Call[];
    return route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });
  return () => page.unroute(url);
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

/** The smallest text of the plates, seat tags, bets and pot as drawn: the font size times the stage's scale. */
const stageFontPx = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('[data-testid="stage"]')!;
    const scale = stage.getBoundingClientRect().width / stage.offsetWidth;
    const parts = '[data-testid$="-plate"] :is(.name, .stack, .t-small), [data-testid$="-seconds"], [data-testid="hero-turn"], .tp-act, .tp-bet .amt, .tp-pot .label, [data-testid="pot"]';
    const texts = [...stage.querySelectorAll<HTMLElement>(parts)].filter((e) => e.getBoundingClientRect().width > 1);
    return Math.min(...texts.map((e) => parseFloat(getComputedStyle(e).fontSize) * scale));
  });

/** Plate texts that are cut or spill out of their plate (the name may end in an ellipsis; a stack must be whole). */
const spilledStacks = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="stage"] [data-testid$="-plate"] .stack')].flatMap((stack) => {
      const [text, plate] = [stack.getBoundingClientRect(), stack.closest('[data-testid$="-plate"]')!.getBoundingClientRect()];
      const range = document.createRange();
      range.selectNodeContents(stack);
      const drawn = range.getBoundingClientRect();
      return drawn.width > plate.width + 0.5 || text.bottom > plate.bottom + 0.5 ? [`${stack.closest('[data-testid$="-plate"]')!.getAttribute("data-testid")} ${(drawn.width - plate.width).toFixed(1)}`] : [];
    }),
  );

/** No two of the six plates, the bets, the pot and the board share space; returns each pair that does, with the overlap in px. */
const collisions = (page: Page): Promise<string[]> =>
  page.evaluate((tolerance) => {
    const parts = [...document.querySelectorAll('[data-testid="stage"] :is([data-testid$="-plate"], [data-testid$="-bet"], [data-testid="pot"], [data-testid="board"], .tp-dealer)')].map((e) => ({ name: e.getAttribute("data-testid") ?? "dealer button", box: (e.closest(".tp-bet") ?? e).getBoundingClientRect() }));
    return parts.flatMap((a, i) =>
      parts.slice(i + 1).flatMap((b) => {
        const by = Math.min(Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left), Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top));
        return by > tolerance ? [`${a.name}/${b.name} ${by.toFixed(1)}`] : [];
      }),
    );
  }, TOLERANCE_PX);

/** An upright phone's second line in a state with no hand in play: the status is drawn, not only read out. */
async function expectStatusDrawn(page: Page, size: Size, words: string): Promise<void> {
  const status = page.getByTestId("table-status");
  await expect(status).toHaveText(words);
  // Its box alone proves nothing: clipped screen-reader text has one too. A point at its start must land on it.
  const drawn = await status.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return e.contains(document.elementFromPoint(r.x + 4, r.y + r.height / 2));
  });
  expect.soft(drawn, `"${words}" is drawn at ${size.width}x${size.height}`).toBe(true);
}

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
    if (size.height > size.width) expect.soft((await boxOf(page, BAND)).height, `band height ${where}`).toBeLessThanOrEqual(WATCHER_BAND_MAX_PX);
    await expectFelt(page, size);
    await expectSeatsClear(page, size);
  }
  await context.close();
});

test("signed out, upright: three lines of the hand under the felt, one brass button and the way to other tables", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  const first = stateFor(null, 1);
  const push = await scriptTable(page, first);
  await page.goto("/table/1");
  await expect(page.getByTestId("watch-log")).toBeVisible();
  await expect(page.getByTestId("seat-1-plate")).toBeVisible();
  // Three seats fold, so the log has more lines than it shows.
  const actions = [1, 2, 3].map((seat) => ({ seq: seat, seat, street: 1, kind: "fold" as const, amount: "0", to: "0" }));
  push({ ...first, hand: { ...first.hand!, actions }, seats: first.seats.map((s) => ({ ...s, folded: s.seat >= 1 && s.seat <= 3 })) });
  const rows = page.getByTestId("watch-log").locator("li");
  await expect(rows).toHaveText(["bob Fold", "cy Fold", "dee Fold"]);
  for (const size of [PORTRAIT[0]!, PORTRAIT[2]!]) {
    await resize(page, size);
    await shot(page, "signed-out", size);
    const where = `at ${size.width}x${size.height}`;
    const [log, band] = [await boxOf(page, '[data-testid="watch-log"]'), await boxOf(page, BAND)];
    expect.soft(log.height, `the log's height ${where}`).toBeLessThanOrEqual(WATCH_LOG_MAX_PX);
    expect.soft(band.height, `band height ${where}`).toBeLessThanOrEqual(WATCHER_BAND_MAX_PX);
    for (const part of [page.getByTestId("watch-log"), page.getByText("You are watching. Sign in to take a seat."), page.getByTestId("connect-button"), page.getByTestId("other-tables")]) {
      await expect.soft(part, where).toBeInViewport({ ratio: 1 });
    }
    for (const id of ["connect-button", "other-tables"]) {
      expect.soft((await boxOf(page, `[data-testid="${id}"]`)).height, `${id} ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
    }
    const brass = await page.evaluate((fill) => [...document.querySelectorAll("a, button")].filter((e) => e.checkVisibility({ visibilityProperty: true }) && getComputedStyle(e).backgroundColor === fill).map((e) => e.textContent), BRASS);
    expect.soft(brass, `brass ${where}`).toEqual(["Sign in to play"]);
    await expectFelt(page, size);
    await expect.soft(page.getByTestId("felt-hand"), `the hand number ${where}`).toHaveText(`${HAND_WORDS} recorded on chain`);
    await expect.soft(page.getByTestId("felt-hand"), `the hand number ${where}`).toBeInViewport({ ratio: 0.99 });
    // The line lies on the felt clear of the board, the pot and the plates.
    const line = await boxOf(page, '[data-testid="felt-hand"]');
    for (const part of ["board", "pot", ...NAMES.map((_, seat) => `seat-${seat}-plate`)]) expect.soft(overlap(line, await boxOf(page, `[data-testid="${part}"]`)), `the hand line over ${part} ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
    console.log(`watcher ${where}: log ${Math.round(log.height)} px`);
  }
  await expect(page.getByTestId("other-tables")).toHaveAttribute("href", "/#tables");
  await context.close();
});

/** The live state with its hand settled: the hand is still in the state while its result shows. Two seats show their cards. */
const settledState = (state: PublicTableState): PublicTableState => ({
  ...state,
  lastResult: {
    handId: HAND, voided: false, board: [0, 14, 28, 42, 4], rake: "0", uncalled: "0",
    seats: state.seats.map((s) => ({ seat: s.seat, username: s.username, bot: false, folded: s.seat > 2, hole: s.seat > 2 ? null : [12 - s.seat, 25 - s.seat] as [number, number], committed: wei(4), payout: s.seat === 1 ? wei(24) : "0" })),
    pots: [{ amount: wei(24), winners: [{ seat: 1, amount: wei(24) }] }],
  },
});

/** The hand's number is drawn once, on the screen, clear of the plates, the board's cards, the pot and the result. */
async function expectHandNumberWithResult(page: Page, size: Size): Promise<void> {
  const where = `with the result at ${size.width}x${size.height}`;
  await expect(page.getByTestId("result-line")).toBeVisible();
  const number = page.getByTestId("felt-hand").filter({ visible: true });
  await expect.soft(number, `the hand number ${where}`).toHaveCount(1, { timeout: 2000 });
  if ((await number.count()) !== 1) return;
  await expect.soft(number, `the hand number ${where}`).toContainText(HAND_WORDS);
  await expect.soft(number, `the hand number ${where}`).toBeInViewport({ ratio: 0.99 });
  const line = (await number.boundingBox()) as Box;
  for (const part of ["pot", "result-line", ...[0, 1, 2, 3, 4].map((i) => `board-card-${i}`), ...NAMES.map((_, seat) => `seat-${seat}-plate`)]) {
    expect.soft(overlap(line, await boxOf(page, `[data-testid="${part}"]`)), `the hand number over ${part} ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
  }
}

test("signed out, upright: the hand number stays on the felt while the result shows", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  const first = stateFor(null, 1);
  const push = await scriptTable(page, first);
  await page.goto("/table/1");
  await expect(page.getByTestId("seat-1-plate")).toBeVisible();
  push(settledState(first));
  for (const size of [PORTRAIT[0]!, PORTRAIT[2]!]) {
    await resize(page, size);
    await shot(page, "result-watching", size);
    await expectHandNumberWithResult(page, size);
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
      // Every control is in view at once, upright too: the presets fit their one row without scrolling.
      for (const control of await controls.all()) {
        const box = (await control.boundingBox()) as Box;
        const name = (await control.getAttribute("data-testid")) ?? (await control.getAttribute("aria-label")) ?? "control";
        expect.soft(Math.min(box.width, box.height), `${name} hit area ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
        expect.soft(inside(box, size), `${name} on screen ${where} ${JSON.stringify(box)}`).toBe(true);
      }
      if (size.height > size.width) {
        const height = (await boxOf(page, BAND)).height;
        console.log(`my turn, controls ${Math.round(height)} px high ${where}`);
        expect.soft(height, `the control block on my turn ${where}`).toBeLessThanOrEqual(CONTROLS_MAX_PX);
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

  test("upright, on their turn a player reads their whole name, four quick raises and no clock on their plate", async () => {
    const unscript = await scriptCommitment(page);
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const size of PORTRAIT) {
      const where = `at ${size.width}x${size.height}`;
      push(stateFor(me, 0));
      await resize(page, size);
      await expect(page.getByTestId("action-bar")).toBeVisible();
      const name = page.locator('[data-testid="seat-0-plate"] .name');
      expect.soft(await name.evaluate((e) => e.scrollWidth <= e.clientWidth), `the name is whole ${where}`).toBe(true);
      await expect.soft(page.getByTestId("hero-turn"), where).toContainText("YOUR TURN");
      await expect.soft(page.getByTestId("hero-clock"), where).toBeHidden();
      await expect.soft(page.locator('[data-testid^="act-preset-"]'), where).toHaveCount(4);
      await expect(page.getByTestId("own-hole")).toBeVisible();
      await expect.soft(page.getByTestId("felt-hand"), `no hand number beside the cards ${where}`).toHaveCount(0);
      // The mark stands right of the cards, over none of them and not over the plate, and on the screen.
      await expect(page.getByTestId("commitment-ok")).toBeVisible();
      const mark = await boxOf(page, '[data-testid="commitment-ok"]');
      const cards = await Promise.all((await page.locator('[data-testid="own-hole"] [data-card]').all()).map(async (card) => (await card.boundingBox()) as Box));
      for (const part of [...cards, await boxOf(page, '[data-testid="seat-0-plate"]')]) expect.soft(overlap(mark, part), `the mark over a card or the plate ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
      const beside = mark.x - Math.max(...cards.map((c) => c.x + c.width));
      expect.soft(beside, `the mark right of the cards ${where}`).toBeGreaterThanOrEqual(-TOLERANCE_PX);
      expect.soft(beside, `the mark close to the cards ${where}`).toBeLessThanOrEqual(MARK_GAP_MAX_PX);
      expect.soft(inside(mark, size), `the mark on the screen ${where}`).toBe(true);
      await shot(page, "my-turn-checked", size);
    }
    await unscript();
  });

  test("upright, every bet stands by its own plate, clear of the pot, the board, the cards, the button and the tags", async () => {
    const unscript = await scriptCommitment(page);
    // A watcher's state before the page loads: an earlier test's seated one would deal this page cards.
    push(stateFor(null, 1));
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    let seq = 0;
    // Watching first: the page keeps the cards it was dealt, so a seated round would leave them on a watcher's felt.
    for (const seated of [false, true]) {
      // A large phone and a small tablet besides: both are upright too.
      for (const size of [...PORTRAIT, { width: 430, height: 932 }, { width: 768, height: 1024 }]) {
        for (const amount of [4, 125]) {
          // 40,000 and 1,250,000 chips at every seat. Each seat also has a fresh action, so its tag is up.
          const base = stateFor(seated ? me : null, seated ? 0 : 1);
          const state: PublicTableState = { ...base, seats: base.seats.map((s) => ({ ...s, streetBet: wei(amount), committed: wei(amount) })) };
          push(state);
          // On a tablet the stage stops at its largest scale and does not fill its room, which is what `resize` waits for.
          if (size.width < 600) await resize(page, size);
          else {
            await page.setViewportSize(size);
            await page.waitForTimeout(600);
          }
          seq += 10;
          // A player's own seat has its tag beside the plate; a watcher's bottom seat has it above, like the others.
          const actions = [0, 1, 2, 3, 4, 5].slice(seated ? 1 : 0).map((seat) => ({ seq: seq + seat, seat, street: 1, kind: "raise" as const, amount: wei(amount), to: wei(amount) }));
          push({ ...state, hand: { ...state.hand!, actions } });
          await expect(page.getByTestId("seat-5-bet")).toBeVisible();
          if (seated) await expect(page.getByTestId("commitment-ok")).toBeVisible();
          await page.waitForTimeout(600);
          const where = `${seated ? "seated" : "watching"}, ${amount === 4 ? "40,000" : "1,250,000"} at ${size.width}x${size.height}`;
          await shot(page, `bets-${seated ? "seated" : "watching"}-${amount === 4 ? "small" : "big"}`, size);
          const found = await page.evaluate(({ seated, tolerance }) => {
            const stage = document.querySelector<HTMLElement>('[data-testid="stage"]')!;
            const scale = stage.getBoundingClientRect().width / stage.offsetWidth;
            const all = (selector: string) => [...stage.querySelectorAll<HTMLElement>(selector)].filter((e) => e.getBoundingClientRect().width > 1);
            const rect = (e: Element) => e.getBoundingClientRect();
            const hero = all('[data-testid="own-hole"] .tp-card').map(rect);
            const areas = [0, 1, 2, 3, 4, 5].map((seat) => [rect(all(`[data-testid="seat-${seat}-plate"]`)[0]!), ...(seated && seat === 0 ? hero : [])]);
            const distance = (x: number, y: number, boxes: DOMRect[]) => Math.min(...boxes.map((b) => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom))));
            const covered = [
              ...all('[data-testid="pot"], .tp-pot .label, [data-testid="board"], .tp-dealer, .tp-card:not(.slot), .tp-act, [data-testid="commitment-ok"], [data-testid="felt-hand"]').map((e) => ({ name: e.getAttribute("data-testid") ?? e.textContent ?? e.className, box: rect(e) })),
              ...areas.map((boxes, seat) => ({ name: `plate ${seat}`, box: boxes[0]! })),
            ];
            const bets = [0, 1, 2, 3, 4, 5].map((seat) => ({ seat, box: rect(all(`[data-testid="seat-${seat}-bet"]`)[0]!.closest(".tp-bet")!) }));
            const view = rect(document.querySelector('[data-testid="table-view"]')!);
            const bad: string[] = [];
            const ratios: string[] = [];
            const meet = (a: DOMRect, b: DOMRect) => Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
            for (const bet of bets) {
              const [x, y] = [(bet.box.left + bet.box.right) / 2, (bet.box.top + bet.box.bottom) / 2];
              const own = distance(x, y, areas[bet.seat]!);
              const other = Math.min(...areas.filter((_, seat) => seat !== bet.seat).map((boxes) => distance(x, y, boxes)));
              ratios.push(`${bet.seat}:${Math.round(own)}/${Math.round(other)}`);
              if (other < 1.5 * own) bad.push(`bet ${bet.seat} is ${Math.round(own)} px from its plate and ${Math.round(other)} px from another`);
              for (const part of covered) if (meet(bet.box, part.box) > tolerance) bad.push(`bet ${bet.seat} over ${part.name} by ${meet(bet.box, part.box).toFixed(1)}`);
              for (const b of bets) if (b.seat > bet.seat && meet(bet.box, b.box) > tolerance) bad.push(`bet ${bet.seat} over bet ${b.seat}`);
              if (bet.box.left < view.left - tolerance || bet.box.right > view.right + tolerance) bad.push(`bet ${bet.seat} is off the screen`);
            }
            // The Chat and Menu buttons lie over the felt's upper corners: no tag, bet or plate goes under them.
            for (const id of ["open-chat", "toggle-drawer"]) {
              const button = rect(document.querySelector(`[data-testid="${id}"]`)!);
              for (const part of [...all(".tp-act"), ...all('[data-testid$="-plate"], .tp-bet')]) {
                if (meet(button, rect(part)) > tolerance) bad.push(`${part.getAttribute("data-testid") ?? part.textContent} under ${id} by ${meet(button, rect(part)).toFixed(1)}`);
              }
            }
            const mine = bets[0]!.box;
            if (seated && !(mine.bottom <= Math.min(...hero.map((h) => h.top)) + tolerance && Math.abs((mine.left + mine.right) / 2 - (view.left + view.right) / 2) <= 2)) bad.push("the viewer's bet is not directly above the own cards");
            const card = (selector: string) => {
              const e = all(selector)[0]!;
              return { width: e.offsetWidth * scale, rank: parseFloat(getComputedStyle(e.querySelector(".rk")!).fontSize) * scale };
            };
            return { bad, ratios, board: card('[data-testid="board"] .tp-card:not(.slot)'), own: seated ? card('[data-testid="own-hole"] .tp-card') : null };
          }, { seated, tolerance: TOLERANCE_PX });
          console.log(`${where}: board card ${found.board.width.toFixed(1)} px (rank ${found.board.rank.toFixed(1)}), own ${found.own ? `${found.own.width.toFixed(1)} px (rank ${found.own.rank.toFixed(1)})` : "-"}; own/other ${found.ratios.join(" ")}`);
          expect.soft(found.bad, where).toEqual([]);
          expect.soft(found.board.rank, `the board's rank ${where}`).toBeGreaterThanOrEqual(16 - 0.05);
          if (found.own) expect.soft(found.own.rank, `the own cards' rank ${where}`).toBeGreaterThanOrEqual(20 - 0.05);
        }
      }
    }
    await unscript();
  });

  test("upright, a chain that cannot be read is a sign beside the cards that says so when tapped", async () => {
    const size = { width: 320, height: 568 };
    const unscript = await scriptCommitment(page, false);
    push(stateFor(me, 0));
    await page.setViewportSize(size);
    await page.goto("/table/1");
    const sign = page.getByTestId("commitment-unknown").getByRole("button", { name: "Chain check unavailable" });
    // The page gives up only after its last retry, about half a minute in.
    test.setTimeout(150_000);
    await expect(sign).toBeVisible({ timeout: 90_000 });
    await page.waitForTimeout(600);
    await shot(page, "chain-unavailable", size);
    const mark = await boxOf(page, '[data-testid="commitment-unknown"]');
    const cards = await Promise.all((await page.locator('[data-testid="own-hole"] [data-card]').all()).map(async (card) => (await card.boundingBox()) as Box));
    for (const part of [...cards, await boxOf(page, '[data-testid="seat-0-plate"]')]) expect.soft(overlap(mark, part), "the sign over a card or the plate").toBeLessThanOrEqual(TOLERANCE_PX);
    expect.soft(inside(mark, size), "the sign on the screen").toBe(true);
    await sign.tap();
    await expect(page.getByText("Could not read the posted commitment from the chain.")).toBeVisible();
    await shot(page, "chain-unavailable-tapped", size);
    await unscript();
  });

  test("upright, a running vote takes a row of its own: the stage still fits its room and no seat is covered", async () => {
    const open = { id: "v1", motion: { kind: "raiseBlinds" as const }, bot: null, startedBy: "bob", voters: [me, "bob"], yes: ["bob"], no: [], needed: 2, endsAtMs: Date.now() + 600_000 };
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    // Watching first: the page keeps the cards it was dealt.
    for (const seated of [false, true]) {
      for (const size of [{ width: 320, height: 568 }, { width: 393, height: 675 }]) {
        push({ ...stateFor(seated ? me : null, seated ? 0 : 1), votes: { open, last: null, blinds: "open", nextBlinds: null, botsOut: [] } });
        await resize(page, size);
        await expect(page.getByTestId("vote-bar")).toBeVisible();
        await page.waitForTimeout(600);
        await shot(page, `vote-${seated ? "seated" : "watching"}`, size);
        const where = `${seated ? "seated" : "watching"} at ${size.width}x${size.height}`;
        const bar = await boxOf(page, '[data-testid="vote-bar"]');
        const view = await boxOf(page, '[data-testid="table-view"]');
        const stage = await boxOf(page, '[data-testid="stage"]');
        expect.soft(bar.y + bar.height, `the vote's row above the felt's room, ${where}`).toBeLessThanOrEqual(view.y + TOLERANCE_PX);
        expect.soft(stage.y, `the stage under the row, ${where}`).toBeGreaterThanOrEqual(view.y - TOLERANCE_PX);
        expect.soft(stage.y + stage.height, `the stage within its room, ${where}`).toBeLessThanOrEqual(view.y + view.height + TOLERANCE_PX);
        for (const seat of [0, 1, 2, 3, 4, 5]) {
          const plate = await boxOf(page, `[data-testid="seat-${seat}-plate"]`);
          expect.soft(overlap(bar, plate), `the vote's row over seat ${seat}, ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
          expect.soft(inside(plate, size), `seat ${seat} on the screen, ${where}`).toBe(true);
        }
      }
    }
    push(stateFor(me, 0));
  });

  test("upright, no clock lies on a name, no button on another, and no flying chip on an amount", async () => {
    const size = { width: 393, height: 675 };
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    const meets = (a: Box, b: Box): boolean => overlap(a, b) > TOLERANCE_PX;
    for (const turn of [1, 2, 3, 4, 5]) {
      push(stateFor(me, turn));
      await page.setViewportSize(size);
      await expect(page.getByTestId(`seat-${turn}-seconds`)).toBeVisible();
      await page.waitForTimeout(600);
      const clock = await boxOf(page, `[data-testid="seat-${turn}-seconds"]`);
      for (const [seat] of [0, 1, 2, 3, 4, 5].entries()) {
        for (const line of await page.locator(`[data-testid="seat-${seat}-plate"] :is(.name, .stack)`).all()) {
          expect.soft(meets(clock, (await line.boundingBox()) as Box), `seat ${turn}'s clock on seat ${seat}'s plate text`).toBe(false);
        }
      }
      expect.soft(inside(clock, size), `seat ${turn}'s clock on the screen`).toBe(true);
    }
    // Waiting with a free seat: the invite stands beside my hand's line, over the four queued actions.
    const state = stateFor(me, 2);
    push({ ...state, seats: state.seats.filter((s) => s.seat !== 4).map((s) => ({ ...s, streetBet: wei(4), committed: wei(4) })) });
    await expect(page.getByTestId("band-invite")).toBeVisible();
    await page.waitForTimeout(600);
    await shot(page, "waiting-invite", size);
    const invite = await boxOf(page, '[data-testid="band-invite"]');
    for (const button of await page.locator('[data-testid="pre-actions"] :is(label, button)').all()) {
      const box = (await button.boundingBox()) as Box;
      expect.soft(meets(invite, box), "the invite on a queued action").toBe(false);
      expect.soft(box.height, "a queued action's height").toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
      expect.soft(inside(box, size), "a queued action on the screen").toBe(true);
    }
    await expect(page.getByTestId("felt-hand"), "no hand number beside my cards").toHaveCount(0);
    // A chip in flight passes under the bets' amounts, never over them.
    const layers = await page.evaluate(() => {
      const stage = document.querySelector('[data-testid="stage"]')!;
      const chip = stage.appendChild(Object.assign(document.createElement("div"), { className: "tp-flight-chip" }));
      const layer = (e: Element) => Number(getComputedStyle(e).zIndex);
      const found = [layer(chip), Math.min(...[...stage.querySelectorAll(".tp-bet")].map(layer))];
      chip.remove();
      return found;
    });
    expect.soft(layers[1]!, "a bet's layer over a flying chip's").toBeGreaterThan(layers[0]!);
  });

  test("upright, the table is an upright oval, seated or watching, waiting or on turn, and stays put at the turn", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    const between: PublicTableState = { ...stateFor(me, 2), hand: null };
    // Watching first: the page keeps the cards it was dealt.
    const states: [string, PublicTableState][] = [["watching", stateFor(null, 1)], ["waiting", stateFor(me, 2)], ["between", between], ["on-turn", stateFor(me, 0)]];
    for (const size of PORTRAIT) {
      const boxes: Record<string, Box> = {};
      for (const [name, state] of states) {
        push(state);
        await page.setViewportSize(size);
        await expect(page.getByTestId("action-bar")).toHaveCount(name === "on-turn" ? 1 : 0);
        await page.waitForTimeout(600);
        const table = await boxOf(page, '[data-testid="stage"] .tp-table-wrap');
        boxes[name] = table;
        const where = `${name} at ${size.width}x${size.height}`;
        console.log(`oval ${where}: ${Math.round(table.width)}x${Math.round(table.height)} (${(table.height / table.width).toFixed(2)}), block ${Math.round((await boxOf(page, BAND)).height)} px`);
        expect.soft(table.height / table.width, `the oval's height over its width, ${where}`).toBeGreaterThanOrEqual(OVAL_MIN_RATIO);
        // Three cards lie there (stateFor): the five places, the two empty ones too, stay in the middle of the felt.
        if (state.hand !== null && ((size.width === 390 && size.height === 844) || (size.width === 393 && size.height === 675))) {
          const places = page.locator('[data-testid="board"] .tp-card');
          await expect(places).toHaveCount(5);
          await expect(page.locator('[data-testid="board"] .tp-card.slot')).toHaveCount(2);
          const [first, last] = [(await places.first().boundingBox()) as Box, (await places.last().boundingBox()) as Box];
          expect.soft(Math.abs((first.x + last.x + last.width) / 2 - (table.x + table.width / 2)), `the board's five places are centered, ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
        }
        await shot(page, `oval-${name}`, size);
      }
      for (const name of ["waiting", "between"]) expect.soft(boxes[name], `the table does not move from ${name} to my turn at ${size.width}x${size.height}`).toEqual(boxes["on-turn"]);
    }
    // A browser's bars come and go while the page is open (an iPhone's Chrome, after being minimized): the oval only changes size.
    push(stateFor(me, 2));
    const shapes: number[] = [];
    for (const size of [{ width: 393, height: 760 }, { width: 393, height: 675 }, { width: 393, height: 760 }]) {
      await page.setViewportSize(size);
      await page.waitForTimeout(600);
      const table = await boxOf(page, '[data-testid="stage"] .tp-table-wrap');
      console.log(`oval resized to ${size.width}x${size.height}: ${Math.round(table.width)}x${Math.round(table.height)} (${(table.height / table.width).toFixed(3)})`);
      shapes.push(table.height / table.width);
      await shot(page, "oval-resized", size);
    }
    for (const shape of shapes) expect.soft(shape, `the same shape at each height: ${shapes.map((s) => s.toFixed(3)).join(", ")}`).toBeCloseTo(shapes[0]!, 2);
  });

  test("upright, a seated player has the result and no hand number beside their cards", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    push(stateFor(me, 2));
    await expect(page.getByTestId("own-hole")).toBeVisible();
    push(settledState(stateFor(me, 2)));
    for (const size of [PORTRAIT[0]!, PORTRAIT[2]!]) {
      await resize(page, size);
      await shot(page, "result-seated", size);
      await expect(page.getByTestId("result-line")).toBeVisible();
      await expect.soft(page.getByTestId("felt-hand"), `no hand number at ${size.width}x${size.height}`).toHaveCount(0);
    }
  });

  // The wallet of this harness is never on the table's network, so a seated player has the network strip.
  test("upright, a seated player's felt uses the room, the strip is clear of the hand and the plates read", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const size of PORTRAIT) {
      const where = `at ${size.width}x${size.height}`;
      push(stateFor(null, 1));
      await resize(page, size);
      const [watching, watchingBand] = [await boxOf(page, FELT), await boxOf(page, BAND)];
      push(stateFor(me, 0));
      await expect(page.getByTestId("action-bar")).toBeVisible();
      await resize(page, size);
      const [felt, band, strip, view] = [await boxOf(page, FELT), await boxOf(page, BAND), await boxOf(page, '[data-testid="network-strip"]'), await boxOf(page, '[data-testid="table-view"]')];
      expect.soft(felt.height, `the seated felt ${where}`).toBeGreaterThanOrEqual(watching.height - (band.height - watchingBand.height) - strip.height - TOLERANCE_PX);
      expect.soft(strip.height, `the strip's height ${where}`).toBeLessThanOrEqual(STRIP_MAX_PX);
      expect.soft(strip.y + strip.height, `the strip stands above the felt's room ${where}`).toBeLessThanOrEqual(view.y + TOLERANCE_PX);
      expect.soft((await boxOf(page, '[data-testid="switch-network"]')).height, `the switch button ${where}`).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
      for (const part of ['[data-testid="own-hole"] [data-card]', '[data-testid="seat-0-plate"]', '[data-testid="board"]']) {
        const box = await boxOf(page, part);
        expect.soft(overlap(strip, box), `the strip over ${part} ${where}`).toBeLessThanOrEqual(TOLERANCE_PX);
        expect.soft(box.y >= view.y - TOLERANCE_PX && box.y + box.height <= view.y + view.height + TOLERANCE_PX, `${part} is whole ${where} ${JSON.stringify(box)}`).toBe(true);
      }
      expect.soft(view.y - strip.height, `the chrome's height ${where}`).toBeLessThanOrEqual(CHROME_MAX_PX);
      await expect.soft(page.getByTestId("felt-hand"), `no hand number beside the cards ${where}`).toHaveCount(0);
      const withStrip = await stageFontPx(page);
      expect.soft(await collisions(page), `seated with the strip ${where}`).toEqual([]);
      expect.soft(await spilledStacks(page), `stacks in their plates with the strip ${where}`).toEqual([]);
      // Without the strip the page is as a player on the right network has it.
      const hidden = await page.addStyleTag({ content: '[data-testid="network-strip"] { display: none !important; }' });
      await resize(page, size);
      const without = await stageFontPx(page);
      expect.soft(await collisions(page), `seated without the strip ${where}`).toEqual([]);
      await hidden.evaluate((e) => (e as Element).remove());
      push(stateFor(null, 1));
      await resize(page, size);
      const watcher = await stageFontPx(page);
      expect.soft(await collisions(page), `watching ${where}`).toEqual([]);
      push(stateFor(me, 0));
      console.log(`${where}: chrome ${Math.round(view.y - strip.height)} px, strip ${Math.round(strip.height)} px, smallest text ${withStrip.toFixed(1)} px with the strip, ${without.toFixed(1)} px without, ${watcher.toFixed(1)} px watching`);
      for (const [name, px] of [["with the strip", withStrip], ["without it", without], ["watching", watcher]] as const) expect.soft(px, `text ${name} ${where}`).toBeGreaterThanOrEqual(MIN_TEXT_PX - 0.05);
      await resize(page, size);
      await shot(page, "seated", size);
      const [name, meta] = [await boxOf(page, '[data-testid="top-bar"] h1'), await boxOf(page, '[data-testid="table-meta-head"] >> xpath=..')];
      // A 320 px window has no width for the stakes on one line beside Cashier and Leave table.
      if (size.width >= 360) expect.soft(meta.y + meta.height - name.y, `the title block is two lines ${where}`).toBeLessThanOrEqual(TITLE_BLOCK_MAX_PX);
      await expect.soft(page.getByTestId("table-meta-head"), `the second line ${where}`).toHaveText("10,000 / 20,000 chips", { timeout: 2000 });
      push(stateFor(me, 2));
      await expect(page.getByTestId("action-bar")).toHaveCount(0);
      const [line, first] = [await boxOf(page, '[data-testid="own-hand-name"]'), await boxOf(page, '[data-testid="pre-fold"]')];
      expect.soft(first.y - (line.y + line.height), `the gap under the hand's name while waiting ${where}`).toBeLessThanOrEqual(WAIT_GAP_MAX_PX);
    }
  });

  test("upright, a state with no hand in play is drawn in the top bar", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const size of [PORTRAIT[0]!, PORTRAIT[2]!]) {
      for (const seated of [true, false]) {
        const base: PublicTableState = { ...stateFor(seated ? me : null, 1), hand: null };
        for (const [status, words] of [["stopped", "Table closed"], ["starting", "Table opening"], ["idle", "Waiting for players"]] as const) {
          push({ ...base, status });
          await page.setViewportSize(size);
          await shot(page, `status-${status}-${seated ? "seated" : "watching"}`, size);
          await expectStatusDrawn(page, size, words);
        }
      }
    }
  });

  // The fork layout run (adiri/src/table/browser/layoutCheck.ts) compares the elements' boxes, clipped or not, so this does too.
  test("upright, the bar has no testnet notice and the whole title block stays inside it in every status", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    for (const size of [PORTRAIT[3]!, PORTRAIT[2]!, PORTRAIT[0]!]) {
      for (const seated of [true, false]) {
        const live = stateFor(seated ? me : null, 1);
        const states: [string, PublicTableState][] = [["in play", live], ["result", { ...live, hand: null }], ["waiting", { ...live, hand: null, status: "idle" }], ["stopped", { ...live, hand: null, status: "stopped" }]];
        const gaps: string[] = [];
        for (const [name, state] of states) {
          push(state);
          await page.setViewportSize(size);
          await expect(page.getByTestId("table-status")).toHaveText({ "in play": "Hand in play", result: "Between hands", waiting: "Waiting for players", stopped: "Table closed" }[name]!);
          await expect(page.getByTestId("leave-table")).toHaveCount(seated ? 1 : 0);
          const boxes = await page.evaluate(() => {
            const box = (id: string) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
            const [head, tail, bar] = [box("table-meta-head"), box("table-meta-tail"), box("top-bar")];
            const drawn = [head, tail].filter((r) => r.width > 1 && r.height > 1);
            return { gap: bar.bottom - Math.max(...drawn.map((r) => r.bottom)) };
          });
          await expect(page.getByTestId("top-bar")).not.toContainText("no value");
          gaps.push(`${name} ${boxes.gap.toFixed(1)}`);
          expect.soft(boxes.gap, `${name}, ${seated ? "seated" : "watching"}, at ${size.width}: the title block ends inside the bar`).toBeGreaterThanOrEqual(0);
        }
        console.log(`title gap at ${size.width} ${seated ? "seated" : "watching"}: ${gaps.join(", ")}`);
      }
    }
  });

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

  test("upright, the menu ends at 55 % of the screen, and a turn is seen and played under it", async () => {
    await page.goto("/table/1");
    await expect(page.getByTestId("seat-1-plate")).toBeVisible();
    // An on-screen keyboard is played by shortening the visible area.
    await page.evaluate(() => {
      const view = window.visualViewport!;
      const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height")!.get!;
      Object.defineProperty(view, "height", { get: () => (window as unknown as { seen?: number }).seen ?? (real.call(view) as number) });
    });
    const keyboard = (height: number | null): Promise<void> =>
      page.evaluate((seen) => {
        Object.assign(window, { seen: seen ?? undefined });
        window.visualViewport!.dispatchEvent(new Event("resize"));
      }, height);
    for (const size of [PORTRAIT[0]!, PORTRAIT[1]!, PORTRAIT[3]!]) {
      for (const tab of ["chat", "cashier", "settings"]) {
        if (tab === "chat" && (await page.getByTestId("open-chat").count()) === 0) continue;
        const where = `${tab} at ${size.width}x${size.height}`;
        push(stateFor(me, 1));
        await resize(page, size);
        // This wallet is on another network: the table says so over the felt once it has asked, and the felt is smaller from then.
        await expect(page.getByTestId("network-strip")).toBeVisible();
        const felt = await boxOf(page, FELT);
        if (tab === "chat") await page.getByTestId("open-chat").tap();
        else {
          await page.locator('button[aria-label="Table menu"]').tap();
          await page.getByTestId(`drawer-tab-${tab}`).tap();
        }
        const sheet = await boxOf(page, '[data-testid="table-drawer"]');
        const view = await boxOf(page, '[data-testid="table-view"]');
        expect.soft(sheet.y + sheet.height, `the menu's lower edge, ${where}`).toBeLessThanOrEqual(Math.max(size.height * 0.55, sheet.y + 200) + 1);
        console.log(`${where}: menu ${Math.round(sheet.y)}-${Math.round(sheet.y + sheet.height)}, table shows ${Math.round((100 * (view.y + view.height - sheet.y - sheet.height)) / view.height)} % of its room`);
        // The table is not rescaled or dimmed under it.
        expect.soft((await boxOf(page, FELT)).height, where).toBeCloseTo(felt.height, 0);
        await shot(page, `menu-${tab}-waiting`, size);
        push(stateFor(me, 0));
        await expect(page.getByTestId("action-bar")).toBeVisible();
        // Under the open menu they take taps like without it (a trial tap waits until the button is enabled and uncovered).
        for (const id of ["act-fold", "act-call"]) await page.getByTestId(id).tap({ trial: true, timeout: 5000 });
        await page.waitForTimeout(400);
        await shot(page, `menu-${tab}-my-turn`, size);
        for (const id of ["act-fold", "act-call", "turn-seconds"]) {
          const box = await boxOf(page, `[data-testid="${id}"]`);
          const hit = await page.getByTestId(id).evaluate((e) => {
            const r = e.getBoundingClientRect();
            const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
            return at !== null && (e.contains(at) || at.contains(e));
          });
          expect.soft(hit, `${id} is uncovered, ${where}`).toBe(true);
          expect.soft(inside(box, size), `${id} is on screen, ${where}`).toBe(true);
        }
        await page.getByTestId("drawer-close").tap();
      }
      // A draft under the keyboard: the turn stands over the field, and nothing is lost or sent.
      const where = `at ${size.width}x${size.height}`;
      push(stateFor(me, 1));
      await page.locator('button[aria-label="Table menu"]').tap();
      // The menu puts the focus on its tab a moment after it opens: typing starts after that.
      await expect(page.locator('#table-drawer [role="tab"]:focus')).toHaveCount(1);
      await page.getByTestId("drawer-tab-cashier").tap();
      const field = page.getByTestId("add-tel-amount");
      await field.fill("12");
      await keyboard(Math.round(size.height * 0.55));
      push(stateFor(me, 0));
      const bar = page.getByTestId("turn-over-field");
      await expect(bar, where).toContainText("Your turn");
      await expect.soft(field, `the focus stays ${where}`).toBeFocused();
      const [over, input] = [await boxOf(page, '[data-testid="turn-over-field"]'), await boxOf(page, '[data-testid="add-tel-amount"]')];
      expect.soft(over.y + over.height, `the bar stands over the field ${where}`).toBeLessThanOrEqual(input.y + TOLERANCE_PX);
      expect.soft(input.y + input.height, `the field is above the keyboard ${where}`).toBeLessThanOrEqual(size.height * 0.55 + TOLERANCE_PX);
      await shot(page, "menu-keyboard-my-turn", size);
      await bar.tap();
      await expect.soft(field, where).not.toBeFocused();
      await keyboard(null);
      await expect.soft(field, `the draft is kept ${where}`).toHaveValue("12");
      await expect.soft(page.getByTestId("action-bar"), where).toBeVisible();
      await page.getByTestId("drawer-close").tap();
    }
    // A tap on the bare felt closes the menu.
    push(stateFor(me, 1));
    await resize(page, PORTRAIT[0]!);
    await page.locator('button[aria-label="Table menu"]').tap();
    const [sheet, view] = [await boxOf(page, '[data-testid="table-drawer"]'), await boxOf(page, '[data-testid="table-view"]')];
    await page.touchscreen.tap(8, (sheet.y + sheet.height + view.y + view.height) / 2);
    await expect(page.getByTestId("table-drawer")).toBeHidden();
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
    // Upright, the bar is one row: the chat line and the link are behind the felt's Chat and Menu buttons.
    await expect(page.getByTestId("chat-ticker")).toHaveCount(0);
    await expect(page.getByTestId("how-it-works")).toBeHidden();
    for (const selector of ['[data-term="blinds"]', '[data-term="hand-fee"]']) {
      const target = page.locator(selector);
      await expect(target).toBeVisible();
      const hit = await target.evaluate((e) => {
        const r = e.getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return { own: e.contains(at), at: at?.outerHTML.slice(0, 120) ?? "nothing" };
      });
      expect.soft(hit.own, `${selector} takes its taps at ${size.width}x${size.height}, not ${hit.at}`).toBe(true);
    }
    console.log(`with a hand fee the chrome is ${Math.round((await boxOf(page, '[data-testid="table-view"]')).y)} px at ${size.width}x${size.height}`);
    await page.getByTestId("toggle-drawer").tap();
    // Upright, the link stands in the Help tab.
    await page.getByTestId("drawer-tab-help").tap();
    const how = page.getByTestId("how-it-works");
    await expect(how).toBeVisible();
    expect((await how.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
    await how.tap();
    await expect(page.getByTestId("trust-note")).toBeVisible();
    await page.getByTestId("drawer-close").tap();
  }
  await context.close();
});

test("an empty table is bare felt, with one solid thing to press at each seat", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PORTRAIT[0]!, hasTouch: true });
  const page = await context.newPage();
  const { address } = await installWallet(page);
  await page.goto("/login");
  await page.getByTestId("login-button").click();
  await page.waitForURL("**/welcome");
  await page.getByTestId("username-input").fill(`e2e_${Math.random().toString(36).slice(2, 10)}`);
  await expect(page.getByTestId("username-availability")).toContainText("Available");
  await page.getByTestId("country-select").selectOption("NL");
  await page.getByTestId("welcome-submit").click();
  await page.waitForURL((url) => url.pathname === "/");

  // A player who can sit (as in table-invite.spec.ts): chips in the lobby balance, the stored session key on chain, the right network.
  const network = loadTelcoinNetwork(ADIRI_PRESET_ENV);
  const key = generatePrivateKey();
  const config: TableServiceConfig = { ...CONFIG, chainId: network.chainId };
  const word = (value: string): string => value.replace(/^0x/, "").padStart(64, "0");
  type Call = { id: number; method: string; params?: { data?: string }[] };
  const answer = ({ id, method, params }: Call) => {
    const data = method === "eth_call" ? (params?.[0]?.data ?? "") : "";
    const result = data.startsWith(toFunctionSelector("lobbyBalance(address)"))
      ? `0x${word(BigInt(wei(150)).toString(16))}`
      : data.startsWith(toFunctionSelector("sessionKeyOf(address)"))
        ? `0x${word(privateKeyToAccount(key).address)}${word((4_000_000_000).toString(16))}`
        : method === "eth_getCode" ? "0x01" : method === "eth_getBalance" ? "0x0" : `0x${"0".repeat(128)}`;
    return { jsonrpc: "2.0", id, result };
  };
  await page.route(`${network.rpcUrls[0]}/**`, (route) => {
    const body = route.request().postDataJSON() as Call | Call[];
    return route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });
  await page.addInitScript(({ entry, value }) => localStorage.setItem(entry, value), { entry: `tp-session-key:${network.chainId}:${config.contracts.playerVault.toLowerCase()}:${address.toLowerCase()}`, value: key });
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: config } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage((message) => {
      if (String(message).includes('"auth"')) ws.send(JSON.stringify({ type: "authed" }));
    });
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: network.chainId, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: { ...stateFor(null, 1), seats: [], hand: null, status: "idle" } }));
  });

  for (const size of [PORTRAIT[0]!, PORTRAIT[4]!, PORTRAIT[3]!, { width: 1440, height: 900 }]) {
    const where = `at ${size.width}x${size.height}`;
    await page.setViewportSize(size);
    await page.goto("/table/1");
    await page.evaluate((id) => (window as unknown as { __testWallet: TestWallet }).__testWallet.setChain(id), `0x${network.chainId.toString(16)}`);
    await expect(page.getByTestId("sit-here-3")).toBeEnabled();
    await page.waitForTimeout(600);
    await shot(page, "empty", size);
    for (let seat = 0; seat < 6; seat++) {
      // A tap 21 px over and under the tile's middle still reaches the button: its press area is 44 px at least.
      const reached = await page.getByTestId(`sit-here-${seat}`).evaluate((button) => {
        const r = button.closest(".tp-plate")!.getBoundingClientRect();
        return [-21, 21].every((dy) => button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + dy)));
      });
      expect.soft(reached, `seat ${seat} takes a tap over 44 px ${where}`).toBe(true);
      const look = await page.getByTestId(`seat-${seat}-plate`).evaluate((e) => [getComputedStyle(e).borderStyle, getComputedStyle(e).backgroundColor]);
      expect.soft(look, `seat ${seat} has a solid ground ${where}`).toEqual(["solid", "rgb(61, 44, 34)"]);
    }
    expect.soft(await page.locator('[data-testid="stage"] .tp-seat .tp-avatar').count(), `no empty circles ${where}`).toBe(0);
    const places = await page.locator('[data-testid="board"] .tp-card.slot').evaluateAll((all) => all.map((e) => [getComputedStyle(e).borderStyle, getComputedStyle(e).backgroundColor, (e as HTMLElement).offsetWidth > 0]));
    expect.soft(places, `the board's places are bare felt, their room kept ${where}`).toEqual(Array(5).fill(["none", "rgba(0, 0, 0, 0)", true]));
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
