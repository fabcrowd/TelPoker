// Scheduled tables and tournaments (PLAN §3.18) as players see them: the lobby's strip and tiles, the panel of a closed table,
// the tournament's lines, on a phone and on a computer, in Chromium and in WebKit (the engine under every iPhone browser, where
// a panel that was fine in Chromium has collapsed before). The server, the chain and the game channel are scripted.
import {
  ADIRI_PRESET_ENV, loadTelcoinNetwork,
  type EventView, type LobbyTableView, type PublicSeatView, type PublicTableState, type TableServiceConfig,
} from "@telcoinpoker/shared";
import { chromium, expect, test, webkit, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { toFunctionSelector } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createProfile, freshName } from "./account";
import { WEB_ORIGIN, WEB_PORT } from "./ports";
import { installWallet, type TestWallet } from "./wallet";

const SIZES = [{ width: 390, height: 844 }, { width: 393, height: 675 }, { width: 320, height: 568 }, { width: 1440, height: 900 }];
const TOLERANCE_PX = 0.5;
const MIN_HIT_PX = 44;
/** A collapsed panel is a sliver of its padding; the shortest whole one holds its name and two lines. */
const PANEL_MIN_PX = 88;
/** Set to a folder to keep a picture of every state at every size. */
const SHOTS = process.env.EVENT_SHOTS;

const network = loadTelcoinNetwork(ADIRI_PRESET_ENV);
const LEDGER = "0x00000000000000000000000000000000000000a1";
/** Chips on Adiri are 10^11 wei each. */
const chips = (n: number): string => (BigInt(n) * 10n ** 11n).toString();
const rules: PublicTableState["rules"] = { smallBlind: chips(50), bigBlind: chips(100), minBuyIn: chips(10_000), maxBuyIn: chips(200_000), maxSeats: 6, rakeBps: 0, rakeCap: "0", actionSeconds: 30 };
const CONFIG: TableServiceConfig = {
  chainId: network.chainId,
  contracts: { complianceRegistry: "0x00000000000000000000000000000000000000c3", playerVault: "0x00000000000000000000000000000000000000b2", handLedger: LEDGER },
  tables: [1, 3, 9].map((table) => ({ table, rules })),
  wsUrl: `ws://localhost:${WEB_PORT}/scripted-table`,
  explorerUrl: null,
};
const MINUTE = 60_000;

const event = (over: Partial<EventView> = {}): EventView => ({
  id: 1, table: 3, kind: "open", name: "Saturday night game", startsAtMs: Date.now() + 42 * MINUTE, closesAtMs: Date.now() - MINUTE, createdAtMs: Date.now() - 60 * MINUTE,
  startedAtMs: null, finishedAtMs: null, calledOffAtMs: null, callOffReason: null, levelMinutes: null, minPlayers: null, winner: null, results: [], ...over,
});
const tournament = (over: Partial<EventView> = {}): EventView => event({ id: 2, table: 9, kind: "tournament", name: "Friday freezeout", levelMinutes: 8, minPlayers: 3, ...over });

const seat = (username: string, at: number): PublicSeatView => ({ seat: at, username, country: "NL", stack: chips(10_000), leaving: false, inHand: false, folded: false, allIn: false, streetBet: "0", committed: "0", bot: false });
const state = (of: EventView | null, names: string[], table = of?.table ?? 9): PublicTableState => ({
  table, status: names.length > 1 ? "running" : "idle", haltReason: null, rules, houseBots: 0, seats: names.map(seat), pending: [], lastResult: null, handsPlayed: 0, hand: null, event: of,
});

const lobbyTable = (id: number, of: EventView | null): LobbyTableView => ({
  id, name: `Table ${id}`, game: "No-limit hold'em", smallBlind: rules.smallBlind, bigBlind: rules.bigBlind, minBuyIn: rules.minBuyIn, maxBuyIn: rules.maxBuyIn, handFee: "0", maxSeats: 6,
  houseBots: 0, seats: [], status: "idle", handInPlay: false, pot: null, stats: { handsSettled: 0, handsPerHour: null, avgPotBb: null }, event: of,
});

/** The chain's public endpoint: chips in the lobby balance and the stored session key, so that a signed-in player may sit. */
async function scriptChain(page: Page, sessionAddress: string): Promise<void> {
  const word = (value: string): string => value.replace(/^0x/, "").padStart(64, "0");
  const answer = ({ id, method, params }: { id: number; method: string; params?: { data?: string }[] }) => {
    const data = method === "eth_call" ? (params?.[0]?.data ?? "") : "";
    const result = data.startsWith(toFunctionSelector("lobbyBalance(address)"))
      ? `0x${word(BigInt(chips(25_000)).toString(16))}`
      : data.startsWith(toFunctionSelector("sessionKeyOf(address)"))
        ? `0x${word(sessionAddress)}${word((4_000_000_000).toString(16))}`
        : method === "eth_getCode" ? "0x01" : method === "eth_getBalance" ? "0x0" : method === "eth_chainId" ? `0x${network.chainId.toString(16)}` : `0x${"0".repeat(128)}`;
    return { jsonrpc: "2.0", id, result };
  };
  await page.route(`${network.rpcUrls[0]}/**`, (route) => {
    const body = route.request().postDataJSON() as Parameters<typeof answer>[0] | Parameters<typeof answer>[0][];
    return route.fulfill({ json: Array.isArray(body) ? body.map(answer) : answer(body) });
  });
}

interface Script {
  state: PublicTableState;
  events: EventView[];
}

async function scriptTable(page: Page, script: Script): Promise<void> {
  await page.route("**/api/table/config", (route) => route.fulfill({ json: { success: true, data: CONFIG } }));
  await page.route("**/api/events", (route) => route.fulfill({ json: { success: true, data: script.events } }));
  await page.routeWebSocket("**/scripted-table", (ws) => {
    ws.onMessage((message) => {
      if (String(message).includes('"auth"')) ws.send(JSON.stringify({ type: "authed" }));
    });
    ws.send(JSON.stringify({ type: "hello", nonce: "ab", chainId: network.chainId, handLedger: LEDGER, authMessage: "x" }));
    ws.send(JSON.stringify({ type: "state", state: script.state }));
  });
}

const shot = async (page: Page, name: string): Promise<void> => {
  const { width, height } = page.viewportSize()!;
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${width}x${height}.png` });
};

async function noSideways(page: Page, where: string): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), where).toBeLessThanOrEqual(1);
}

/** The panel is whole: not collapsed, inside the window, and what it needs to get ready is in view. */
async function expectPanel(page: Page, where: string, inView?: string): Promise<void> {
  const panel = page.getByTestId("event-panel");
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  const size = page.viewportSize()!;
  expect(box.height, `${where}: panel height`).toBeGreaterThanOrEqual(PANEL_MIN_PX);
  expect(box.width, `${where}: panel width`).toBeGreaterThanOrEqual(220);
  expect(box.x, where).toBeGreaterThanOrEqual(-TOLERANCE_PX);
  expect(box.y, where).toBeGreaterThanOrEqual(-TOLERANCE_PX);
  expect(box.x + box.width, where).toBeLessThanOrEqual(size.width + TOLERANCE_PX);
  expect(box.y + box.height, where).toBeLessThanOrEqual(size.height + TOLERANCE_PX);
  if (inView) await expect(panel.getByTestId(inView)).toBeInViewport({ ratio: 1 });
  await noSideways(page, where);
}

/** The phone sizes of table-phone.spec.ts, upright and on its side. */
const PHONE_SIZES = [
  { width: 390, height: 844 }, { width: 390, height: 664 }, { width: 360, height: 640 }, { width: 320, height: 568 }, { width: 393, height: 675 },
  { width: 956, height: 440 }, { width: 932, height: 430 }, { width: 844, height: 390 }, { width: 812, height: 375 }, { width: 740, height: 360 }, { width: 667, height: 375 },
];

/** What the countdown's card or line lies over, and whether it or a seat has left the window. */
const covered = (page: Page, testId: string): Promise<string[]> =>
  page.evaluate((id) => {
    const own = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
    const out: string[] = [];
    if (own.top < -1 || own.left < -1 || own.right > window.innerWidth + 1 || own.bottom > window.innerHeight + 1) out.push("out of the window");
    const parts = '[data-testid$="-plate"], [data-testid="pot"], [data-testid="board"], [data-testid="own-hole"], [data-testid="vote-bar"], [data-testid="table-drawer"], [data-testid="action-band"], [data-testid="table-page"] footer';
    for (const other of document.querySelectorAll(parts)) {
      const box = other.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const name = other.getAttribute("data-testid") ?? "action area";
      if (Math.min(own.right, box.right) - Math.max(own.left, box.left) > 1 && Math.min(own.bottom, box.bottom) - Math.max(own.top, box.top) > 1) out.push(name);
      else if (name.endsWith("-plate") && (box.top < -1 || box.bottom > window.innerHeight + 1)) out.push(`${name} out of the window`);
    }
    return out;
  }, testId);

/** A seated player keeps the table's middle: a strip above the room, and no panel over it. */
async function expectStripClear(page: Page, where: string): Promise<void> {
  const strip = page.getByTestId("event-strip");
  await expect(strip).toBeVisible();
  await expect(page.getByTestId("event-panel")).toHaveCount(0);
  const box = (await strip.boundingBox())!;
  const room = (await page.getByTestId("table-view").boundingBox())!;
  expect(box.y + box.height, `${where}: the strip stands above the room`).toBeLessThanOrEqual(room.y + TOLERANCE_PX);
  expect(box.height, `${where}: the strip is slim`).toBeLessThanOrEqual(84);
  expect(room.height, `${where}: the room keeps its height`).toBeGreaterThan(page.viewportSize()!.height * 0.35);
  await noSideways(page, where);
}

for (const engine of [chromium, webkit]) {
  test.describe(engine.name(), () => {
    let browser: Browser;
    let player: BrowserContext;
    let me: string;
    let sessionKey: `0x${string}`;
    let owner: string;

    const open = async (context: BrowserContext, size: (typeof SIZES)[number], script: Script, path = `/table/${script.state.table}`): Promise<Page> => {
      const page = await context.newPage();
      await page.setViewportSize(size);
      await scriptTable(page, script);
      await page.goto(path);
      return page;
    };
    /** A signed-in page on the table's network, with its session key stored and known to the chain. */
    const openSignedIn = async (size: (typeof SIZES)[number], script: Script): Promise<Page> => {
      const page = await player.newPage();
      await page.setViewportSize(size);
      await installWallet(page, sessionOwnerKey);
      // Before the app's own scripts run, so that it never sees the wallet on no network.
      // Init scripts run in no set order, so this waits for the wallet to be there.
      await page.addInitScript((id) => {
        const wait = setInterval(() => {
          const wallet = (window as unknown as { __testWallet?: TestWallet }).__testWallet;
          if (!wallet) return;
          clearInterval(wait);
          wallet.setChain(id);
        }, 1);
      }, `0x${network.chainId.toString(16)}`);
      await scriptChain(page, privateKeyToAccount(sessionKey).address);
      await page.addInitScript(({ entry, value }) => localStorage.setItem(entry, value), { entry: `tp-session-key:${network.chainId}:${CONFIG.contracts.playerVault.toLowerCase()}:${owner.toLowerCase()}`, value: sessionKey });
      await scriptTable(page, script);
      await page.goto(`/table/${script.state.table}`);
      await expect(page.getByTestId("table-view")).toBeVisible();
      await expect(page.getByTestId("switch-network")).toHaveCount(0);
      return page;
    };
    let sessionOwnerKey: `0x${string}`;

    test.beforeAll(async () => {
      browser = await engine.launch({ channel: engine === chromium ? "chrome" : undefined });
      player = await browser.newContext({ baseURL: WEB_ORIGIN, hasTouch: true });
      sessionKey = generatePrivateKey();
      sessionOwnerKey = generatePrivateKey();
      owner = privateKeyToAccount(sessionOwnerKey).address;
      me = freshName();
      const first = await player.newPage();
      await installWallet(first, sessionOwnerKey);
      await first.goto("/login");
      await first.getByTestId("login-button").click();
      await createProfile(first, me);
      await first.close();
    });

    test.afterAll(async () => {
      await browser?.close();
    });

    test("the lobby: a strip of the next games, the countdown on the tiles, no Sit where nobody may enter", async () => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN, hasTouch: true });
      const tables = [
        lobbyTable(1, null),
        lobbyTable(3, event()),
        lobbyTable(5, event({ id: 5, table: 5, name: "Sunday table", startsAtMs: Date.now() + 2 * 24 * 60 * MINUTE, closesAtMs: Date.now() + 24 * 60 * MINUTE })),
        lobbyTable(6, event({ id: 6, table: 6, name: "Late game", startsAtMs: Date.now() + 3 * 60 * MINUTE })),
        lobbyTable(9, tournament({ startsAtMs: Date.now() + 90 * MINUTE })),
        lobbyTable(10, null),
      ];
      const page = await context.newPage();
      await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: tables } }));
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.goto("/");
        const strip = page.getByTestId("next-games");
        await expect(strip).toContainText("and 1 more");
        await expect(page.getByTestId("lobby-row-10")).toHaveCount(0);
        const row = page.getByTestId("lobby-row-3");
        await expect(row).toContainText(/Opens in 4[12]:\d\d/);
        await expect(row.getByRole("link", { name: "Sit at Table 3" })).toHaveCount(0);
        const before = await row.getByTestId("lobby-event").textContent();
        await expect.poll(() => row.getByTestId("lobby-event").textContent()).not.toBe(before);
        await expect(page.getByTestId("lobby-row-9")).toContainText("Tournament: Friday freezeout");
        for (const button of await strip.getByRole("link").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(MIN_HIT_PX - TOLERANCE_PX);
        await noSideways(page, `lobby ${size.width}`);
        await strip.scrollIntoViewIfNeeded();
        await shot(page, `${engine.name()}-lobby`);
      }
      await context.close();
    });

    test("a closed table, signed out: the panel with the sign-in, on a wrong clock too", async () => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN, hasTouch: true });
      // A phone whose clock is ten minutes behind.
      await context.addInitScript(() => {
        const real = Date.now.bind(Date);
        Date.now = () => real() - 10 * 60_000;
      });
      for (const size of SIZES) {
        const of = event();
        const page = await open(context, size, { state: state(of, ["ann", "bob"]), events: [of] });
        await expectPanel(page, `signed out ${size.width}x${size.height}`, "connect-button");
        await expect(page.getByTestId("event-countdown")).toContainText(/Opens in (41|42):\d\d/);
        await expect(page.getByTestId("connect-button")).toHaveCount(1);
        // The line under the room is whole too. WebKit needs the action band to be as high as what it holds.
        await expect(page.getByTestId("table-main").getByText("You are watching.", { exact: true })).toBeInViewport({ ratio: 1 });
        await shot(page, `${engine.name()}-closed-signed-out`);
        await page.close();
      }
      await context.close();
    });

    test("a closed table opens by itself, and says so", async () => {
      const size = SIZES[1]!;
      const of = event({ startsAtMs: Date.now() + 8_000 });
      const page = await openSignedIn(size, { state: state(of, ["ann"]), events: [of] });
      await expectPanel(page, "about to open");
      await expect(page.getByTestId("sit-here-2")).toHaveCount(0);
      await expect(page.getByTestId("event-panel")).toHaveCount(0, { timeout: 15_000 });
      expect(Date.now()).toBeGreaterThanOrEqual(of.startsAtMs - 1_500);
      await expect(page.getByTestId("sit-here-2")).toBeVisible();
      await expect(page.getByTestId("event-said")).toHaveText("Table 3 is open");
      await shot(page, `${engine.name()}-opened`);
      await page.close();
    });

    test("a tournament: the panel before, seating and its fixed buy-in, running, out, over and called off", async () => {
      for (const size of SIZES) {
        const where = `${engine.name()} ${size.width}x${size.height}`;
        const soon = tournament();
        let page = await openSignedIn(size, { state: state(soon, []), events: [soon] });
        await expectPanel(page, `${where} before`);
        await expect(page.getByTestId("event-panel")).toContainText("Who leaves takes the chips they still have and is out.");
        await shot(page, `${engine.name()}-tournament-before`);
        await page.close();

        const seating = tournament({ startsAtMs: Date.now() + 9 * MINUTE });
        page = await openSignedIn(size, { state: state(seating, ["ann", "bob"]), events: [seating] });
        await expect(page.getByTestId("event-strip")).toContainText("Seats are open. Starts in 0");
        await expect(page.getByTestId("event-strip")).toContainText("2 of 6 seated, 3 needed");
        await shot(page, `${engine.name()}-tournament-seating`);
        await page.getByTestId("sit-here-3").click();
        const sheet = page.getByTestId("sit-panel");
        await expect(sheet.locator("input")).toHaveCount(0);
        await expect(sheet).toContainText("10,000 chips");
        await expect(sheet.getByTestId("sit-leaving")).toBeInViewport({ ratio: 1 });
        await expect(sheet.getByTestId("sit-confirm")).toBeInViewport({ ratio: 1 });
        await shot(page, `${engine.name()}-tournament-buyin`);
        await page.close();

        const running = tournament({ startsAtMs: Date.now() - 9 * MINUTE, startedAtMs: Date.now() - 9 * MINUTE });
        const second = { ...rules, smallBlind: chips(100), bigBlind: chips(200) };
        page = await openSignedIn(size, { state: { ...state(running, [me, "bob", "cy"]), rules: second }, events: [running] });
        await expect(page.getByTestId("event-strip")).toContainText("3 players left");
        await expect(page.getByTestId("event-strip")).toContainText("Level 2");
        await expectStripClear(page, `${where} running`);
        await shot(page, `${engine.name()}-tournament-running`);
        await page.close();

        const out = { ...running, results: [{ place: 3, username: me, reason: "out_of_chips" as const, chips: "0", atMs: Date.now() }] };
        page = await openSignedIn(size, { state: state(out, ["bob", "cy"]), events: [out] });
        await expect(page.getByTestId("event-strip")).toContainText("You finished 3rd");
        await shot(page, `${engine.name()}-tournament-out`);
        await page.close();

        const over = tournament({
          startsAtMs: Date.now() - 60 * MINUTE, startedAtMs: Date.now() - 60 * MINUTE, finishedAtMs: Date.now() - MINUTE, winner: "bob",
          results: ["bob", "cy", "ann", me].map((username, i) => ({ place: i + 1, username, reason: "out_of_chips" as const, chips: "0", atMs: Date.now() })),
        });
        page = await openSignedIn(size, { state: state(null, []), events: [over] });
        await expectPanel(page, `${where} over`);
        await expect(page.getByTestId("event-panel")).toContainText("bob won");
        await shot(page, `${engine.name()}-tournament-over`);
        await page.close();

        const off = tournament({ startsAtMs: Date.now() - 20 * MINUTE, calledOffAtMs: Date.now() - 10 * MINUTE, callOffReason: "Too few players sat down." });
        page = await openSignedIn(size, { state: state(null, []), events: [off] });
        await expectPanel(page, `${where} called off`);
        await expect(page.getByTestId("event-panel")).toContainText("back in the lobby balance");
        await shot(page, `${engine.name()}-tournament-called-off`);
        await page.close();
      }
    });

    test("a tournament's table with no tournament: one line and the other tables, nothing to sit with", async () => {
      const context = await browser.newContext({ baseURL: WEB_ORIGIN, hasTouch: true });
      for (const size of SIZES) {
        for (const who of ["signed-out", "signed-in"] as const) {
          const script = { state: state(null, []), events: [] };
          const page = who === "signed-out" ? await open(context, size, script) : await openSignedIn(size, script);
          const where = `${engine.name()} ${size.width}x${size.height} ${who}`;
          await expect(page.getByText("No tournament is planned here."), where).toBeInViewport({ ratio: 1 });
          const other = page.getByTestId("other-tables");
          await expect(other, where).toBeInViewport({ ratio: 1 });
          expect((await other.boundingBox())!.height, `${where}: hit area`).toBeGreaterThanOrEqual(size.width < 1000 ? MIN_HIT_PX - TOLERANCE_PX : 24);
          await expect(page.locator('[data-testid="connect-button"], [data-testid^="sit-here-"], [data-testid^="empty-seat-"], [data-testid="buy-in-range"], [data-testid$="-invite"]'), where).toHaveCount(0);
          await noSideways(page, where);
          if (who === "signed-out") await shot(page, `${engine.name()}-quiet`);
          await page.close();
        }
      }
      await context.close();
    });

    test("on a phone the card and the line cover no seat, pot, card, vote notice, sheet or control", async () => {
      // One page for each state, resized through the sizes: a page load for every size is so many requests that the test
      // server's limit for one address then refuses the next sign-up.
      const atEachSize = async (page: Page, check: (where: string) => Promise<void>): Promise<void> => {
        for (const size of PHONE_SIZES) {
          await page.setViewportSize(size);
          await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 150))));
          await check(`${engine.name()} ${size.width}x${size.height}`);
        }
      };
      const first = PHONE_SIZES[0]!;
      const of = event();

      let page = await open(player, first, { state: state(of, ["ann", "bob"]), events: [of] });
      await atEachSize(page, async (where) => {
        await expect(page.getByTestId("event-panel")).toBeVisible();
        await expect.poll(() => covered(page, "event-panel"), { message: `${where} card` }).toEqual([]);
        // The line that says why there is no seat is whole too, also in the narrow column of a phone on its side.
        await expect(page.getByTestId("action-band").getByText(/You are watching\./)).toBeInViewport({ ratio: 1 });
        await shot(page, `${engine.name()}-phone-card`);
      });
      await page.close();

      const votes = { open: { id: "1", motion: { kind: "raiseBlinds" }, bot: null, startedBy: "bob", yes: ["bob"], no: [], voters: [me, "bob"], needed: 2, endsAtMs: Date.now() + 5 * MINUTE }, last: null, blinds: { level: 0, canDouble: true }, nextBlinds: { smallBlind: chips(100), bigBlind: chips(200) }, botsOut: [] };
      page = await openSignedIn(first, { state: { ...state(of, [me, "bob"]), votes: votes as never }, events: [of] });
      await atEachSize(page, async (where) => {
        // A running vote has the head to itself: the line gives way, and comes back after it (Votes.module.css).
        await expect(page.getByTestId("vote-yes"), where).toBeInViewport({ ratio: 1 });
        await expect(page.getByTestId("event-strip"), where).toBeHidden();
      });
      await page.close();

      page = await openSignedIn(first, { state: state(of, [me, "bob"]), events: [of] });
      await atEachSize(page, async (where) => {
        await expect(page.getByTestId("event-strip")).toBeVisible();
        await expect.poll(() => covered(page, "event-strip"), { message: `${where} line` }).toEqual([]);
        await shot(page, `${engine.name()}-phone-line`);
      });
      await page.setViewportSize(first);
      await page.getByTestId("toggle-drawer").click();
      await expect(page.getByTestId("table-drawer")).toBeVisible();
      await atEachSize(page, async (where) => {
        await expect.poll(() => covered(page, "event-strip"), { message: `${where} line, sheet open` }).toEqual([]);
      });
      await page.close();
    });

    test("a seated player before the opening keeps the table", async () => {
      for (const size of SIZES) {
        const of = event();
        const page = await openSignedIn(size, { state: state(of, [me, "bob"]), events: [of] });
        await expectStripClear(page, `seated ${size.width}x${size.height}`);
        await shot(page, `${engine.name()}-seated`);
        await page.close();
      }
    });
  });
}
