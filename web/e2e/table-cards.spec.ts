import type { HandResultView, PublicHandView, PublicSeatView, PublicTableState, TableServiceConfig } from "@telcoinpoker/shared";
import { expect, test, type Page } from "@playwright/test";
import { WEB_PORT } from "./ports";

// The table page in a real browser against a scripted game channel: it samples every frame while cards are dealt and turned.
const HAND = "77";
const LEDGER = "0x00000000000000000000000000000000000000a1";
const BOARD = [0, 14, 28, 42, 7];
const HOLES: [number, number][] = [[12, 25], [3, 30], [5, 45]];
const wei = (n: number): string => (BigInt(n) * 10n ** 15n).toString();

const rules: PublicTableState["rules"] = { smallBlind: wei(1), bigBlind: wei(2), minBuyIn: wei(40), maxBuyIn: wei(200), maxSeats: 6, rakeBps: 0, rakeCap: "0", actionSeconds: 45 };
const CONFIG: TableServiceConfig = {
  chainId: 2017,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: "0x00000000000000000000000000000000000000b2", handLedger: LEDGER },
  tables: [{ table: 1, rules }],
  wsUrl: `ws://localhost:${WEB_PORT}/scripted-table`,
  explorerUrl: null,
};

const seat = (n: number, over: Partial<PublicSeatView> = {}): PublicSeatView =>
  ({ seat: n, username: ["ann", "bob", "cy"][n] as string, country: "NL", stack: wei(100), leaving: false, inHand: true, folded: false, allIn: false, streetBet: "0", committed: wei(2), bot: false, ...over });
const stateOf = (hand: Partial<PublicHandView> | null, seats: PublicSeatView[], lastResult: HandResultView | null = null): PublicTableState => ({
  table: 1, status: "running", haltReason: null, rules, houseBots: 0, seats, pending: [], lastResult, handsPlayed: 1,
  hand: hand === null ? null : { handId: HAND, stage: "betting", buttonSeat: 0, street: 0, board: [], pot: wei(6), betToMatch: "0", turn: null, ...hand },
});
const RESULT: HandResultView = {
  handId: HAND, voided: false, board: BOARD, rake: "0", uncalled: "0", pots: [{ amount: wei(200), winners: [{ seat: 0, amount: wei(200) }] }],
  seats: [0, 1, 2].map((n) => ({ seat: n, username: ["ann", "bob", "cy"][n] as string, folded: n === 2, hole: HOLES[n] as [number, number], shown: n === 2 ? [false, false] : [true, true], committed: wei(n === 2 ? 0 : 100), payout: n === 0 ? wei(200) : "0", bot: false })),
};
const allIn = (holes: boolean): PublicSeatView[] => [0, 1, 2].map((n) => (n === 2 ? seat(n, { folded: true }) : seat(n, { stack: "0", allIn: true, committed: wei(100), ...(holes ? { hole: HOLES[n] } : {}) })));

/** One painted frame: which cards are covered by a back, which lie open, and whether the result is on the felt. */
interface Frame {
  covered: number[];
  open: number[];
  hands: number[];
  result: boolean;
}

async function openTable(page: Page): Promise<(state: PublicTableState) => void> {
  let push: ((text: string) => void) | null = null;
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    push = (text) => ws.send(text);
    ws.onMessage(() => undefined);
    push(JSON.stringify({ type: "hello", nonce: "ab", chainId: 2017, handLedger: LEDGER, authMessage: "x" }));
    push(JSON.stringify({ type: "state", state: stateOf({ stage: "seeds", actions: [] }, [0, 1, 2].map((n) => seat(n))) }));
  });
  await page.goto("/table/1");
  await expect(page.getByTestId("seat-1-plate")).toBeVisible();
  return (state) => push?.(JSON.stringify({ type: "state", state }));
}

/** Samples every painted frame until `readFrames`. A card counts as open when nothing covers it and it is not still on its way. */
const watchFrames = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const w = window as unknown as { frames: unknown[]; stop: boolean };
    w.frames = [];
    w.stop = false;
    const cards = (selector: string, covered: boolean): number[] =>
      [...document.querySelectorAll<HTMLElement>(selector)]
        .filter((c) => (covered ? c.querySelector(".tp-sweat-card") !== null : c.querySelector(".tp-sweat-card") === null && Number(getComputedStyle(c).opacity) > 0.9))
        .map((c) => Number(c.dataset.card));
    const sample = (): void => {
      w.frames.push({
        covered: cards('[data-testid="board"] [data-card]', true),
        open: cards('[data-testid="board"] [data-card]', false),
        hands: cards("[data-revealed-hand]", false),
        result: document.querySelector('[data-testid="result-line"] p') !== null,
      });
      if (!w.stop) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
const readFrames = (page: Page): Promise<Frame[]> =>
  page.evaluate(() => {
    const w = window as unknown as { frames: unknown[]; stop: boolean };
    w.stop = true;
    return w.frames;
  }) as Promise<Frame[]>;

/** The open cards in the order they turned over. */
const order = (frames: Frame[], of: (f: Frame) => number[]): number[] => [...new Set(frames.flatMap(of))];
const counts = (frames: Frame[], of: (f: Frame) => number[]): number[] => frames.map((f) => of(f).length).filter((n, i, all) => i === 0 || n !== all[i - 1]);

test("the dealer turns the flop card by card", async ({ page }) => {
  const push = await openTable(page);
  await expect(page.locator('[data-testid="seat-1-cards"] .back')).toHaveCount(0);
  push(stateOf({}, [0, 1, 2].map((n) => seat(n))));
  await expect(page.locator('[data-testid="seat-1-cards"] .back')).toHaveCount(2);
  await watchFrames(page);
  push(stateOf({ street: 1, board: BOARD.slice(0, 3) }, [0, 1, 2].map((n) => seat(n))));
  await expect(page.locator('[data-testid="board"] .tp-sweat-card')).toHaveCount(3);
  await page.screenshot({ path: test.info().outputPath("flop.png") });
  await expect(page.locator('[data-testid="board"] .tp-sweat-card')).toHaveCount(0);
  const frames = await readFrames(page);
  expect(order(frames, (f) => f.open)).toEqual(BOARD.slice(0, 3));
  // Never two in one frame, and never a face before its turn.
  expect(counts(frames, (f) => f.open)).toEqual([0, 1, 2, 3]);
});

test("an all-in shows the hands first, then the board card by card, and only then the result", async ({ page }) => {
  const push = await openTable(page);
  push(stateOf({}, allIn(false)));
  await expect(page.locator('[data-testid="seat-1-cards"] .back')).toHaveCount(2);
  await watchFrames(page);
  push(stateOf({ street: 3, board: BOARD, stage: "settling" }, allIn(true)));
  // The chain settles long before the cards have turned.
  await page.waitForTimeout(300);
  push(stateOf(null, [0, 1, 2].map((n) => seat(n, { inHand: false })), RESULT));
  await expect(page.locator('[data-testid="board"] .tp-sweat-card')).toHaveCount(2, { timeout: 8000 });
  await page.screenshot({ path: test.info().outputPath("before-turn.png") });
  await expect(page.getByTestId("result-line")).toContainText("ann wins");
  await page.screenshot({ path: test.info().outputPath("result.png") });
  const frames = await readFrames(page);
  expect(counts(frames, (f) => f.open)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(order(frames, (f) => f.open)).toEqual(BOARD);
  const first = (when: (f: Frame) => boolean): number => frames.findIndex(when);
  expect(first((f) => f.hands.length === 4)).toBeGreaterThan(-1);
  expect(first((f) => f.hands.length === 4)).toBeLessThan(first((f) => f.open.length === 1));
  expect(first((f) => f.result)).toBeGreaterThan(first((f) => f.open.length === 5));
  // The folded hand is in the result message and stays off the felt.
  expect(frames.some((f) => f.hands.some((c) => (HOLES[2] as number[]).includes(c)))).toBe(false);
});

test("a beaten hand goes to the muck, and its player can still show a card", async ({ page }) => {
  const push = await openTable(page);
  const live = [0, 1, 2].map((n) => seat(n, { folded: n === 2 }));
  push(stateOf({ street: 3, board: BOARD }, live));
  const shown = (bob: [boolean, boolean]): HandResultView => ({ ...RESULT, seats: RESULT.seats.map((s) => (s.seat === 1 ? { ...s, shown: bob } : s)) });
  const idle = [0, 1, 2].map((n) => seat(n, { inHand: false }));
  push(stateOf(null, idle, shown([false, false])));
  await expect(page.getByTestId("seat-1-mucked")).toBeVisible();
  await expect(page.locator('[data-testid="seat-0-revealed"] [data-card]')).toHaveCount(2);
  await expect(page.locator('[data-testid="seat-1-cards"]')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("muck.png") });
  push(stateOf(null, idle, shown([false, true])));
  await expect(page.locator('[data-testid="seat-1-revealed"] [data-card]')).toHaveCount(1);
  await expect(page.locator('[data-testid="seat-1-revealed"] .back')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath("one-card.png") });
});
