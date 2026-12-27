// The table page on a phone, upright and on its side: the sign-in step stays off the felt, the action band is only as tall as
// what it holds, and in landscape the felt takes most of the screen. Boxes are measured; the shell clips, so nothing ever scrolls.
import { ADIRI_PRESET_ENV, handLedgerAbi, loadTelcoinNetwork, type PublicSeatView, type PublicTableState, type TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, encodePacked, keccak256, toFunctionSelector, type Hex } from "viem";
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
/** A signed-out watcher's band on an upright phone also holds three lines of the hand log. */
const WATCHER_BAND_MAX_PX = 150;
const WATCH_LOG_MAX_PX = 72;
const BRASS = "rgb(233, 180, 76)";
/** An upright phone's control block on the player's turn (no safe-area inset in this browser). */
const CONTROLS_MAX_PX = 190;
/** An upright phone's top bar with the testnet notice, and the strip a seated player on another network has under it. */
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
    ws.onMessage(() => undefined);
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    send(latest);
  });
  return (state) => {
    latest = state;
    send(state);
  };
}

/** Scripts the chain's public endpoint so that the viewer's two aces match the commitment posted for seat 0. */
async function scriptCommitment(page: Page): Promise<() => Promise<void>> {
  const zero: Hex = `0x${"0".repeat(64)}`;
  const posted = keccak256(encodePacked(["uint64", "uint8", "uint8", "uint8", "bytes32"], [BigInt(HAND), 0, 12, 25, `0x${"11".repeat(32)}`]));
  const meta = encodeFunctionResult({ abi: handLedgerAbi, functionName: "handMeta", result: [zero, 0n, 1, 1, 0, 0n, 0, [0, 1, 2, 3, 4, 5], [], []] });
  const log = {
    topics: encodeEventTopics({ abi: handLedgerAbi, eventName: "StreetDealt", args: { handId: BigInt(HAND) } }),
    data: encodeAbiParameters([{ type: "uint8" }, { type: "bytes" }], [0, encodeAbiParameters([{ type: "bytes32[]" }], [[posted]])]),
  };
  type Call = { id: number; method: string; params?: { data?: string }[] };
  const answer = ({ id, method, params }: Call) => {
    const result = method === "eth_getLogs" ? [log]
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
  test("upright, the testnet notice starts under the whole title block in every status", async () => {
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
            const [head, tail, banner] = [box("table-meta-head"), box("table-meta-tail"), box("testnet-banner")];
            const drawn = [head, tail].filter((r) => r.width > 1 && r.height > 1);
            return { gap: banner.top - Math.max(...drawn.map((r) => r.bottom)) };
          });
          gaps.push(`${name} ${boxes.gap.toFixed(1)}`);
          expect.soft(boxes.gap, `${name}, ${seated ? "seated" : "watching"}, at ${size.width}: the title block ends above the notice`).toBeGreaterThanOrEqual(0);
        }
        console.log(`notice gap at ${size.width} ${seated ? "seated" : "watching"}: ${gaps.join(", ")}`);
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
    // Upright, the bar is one row and the testnet notice: the chat line and the link are behind the felt's Chat and Menu buttons.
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
