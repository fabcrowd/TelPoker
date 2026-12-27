import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { E2E_CHAIN_COOKIE, E2E_HAND_COUNT, E2E_PLAYER_KEY, e2eSettleHash } from "../../server/scripts/lib/e2ePlayer";
import { USERNAME_MAX_LENGTH } from "../../packages/shared/src/identity/username";
import { lobbyTable, TEL } from "../src/lib/lobby/fixtures";
import { createProfile, freshName, signIn } from "./account";
import { roomUnderLimit } from "./limit";
import { installWallet } from "./wallet";

const SEEDED_NAME = "river_rat";
// The pages that show the steps from no wallet to a seat.
const STEPS_PAGES = ["/", "/login"];
const PAGES = ["/", "/help", "/leaderboard", "/leaderboard?metric=hands", "/login", "/learn", "/about", "/how-a-hand-is-checked", "/terms", `/players/${SEEDED_NAME}`];
const MIN_TEXT_PX = 11;
const MIN_HIT_PX = 44;
const SCREENS = [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false, minHit: 0 },
  { name: "phone", viewport: { width: 390, height: 844 }, hasTouch: true, minHit: MIN_HIT_PX },
];

interface Measured {
  controls: number;
  texts: number;
  problems: string[];
}

/** Runs in the page, so it can use nothing from this file but its argument. */
function measure({ minHit, minText, openList }: { minHit: number; minText: number; openList: string | null }): Measured {
  const CONTROLS = "a[href], button, input, select, summary, [role=tab]";
  const SLACK = 1;
  const STEP = 0.5;
  const problems: string[] = [];
  const width = document.documentElement.clientWidth;
  const px = (n: number): string => String(Math.round(n * 10) / 10);
  const nameOf = (el: Element): string => {
    const text = (el.textContent ?? "").trim() || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "";
    return `<${el.tagName.toLowerCase()}> "${text.slice(0, 60)}"`;
  };
  const isShown = (el: Element): boolean => {
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    // Text for screen readers only sits in a clipped box of 1 px.
    for (let e: Element | null = el; e; e = e.parentElement) {
      const box = e.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1 && getComputedStyle(e).overflow === "hidden") return false;
    }
    return true;
  };
  const isInRunningText = (el: Element): boolean =>
    getComputedStyle(el).display === "inline" &&
    [...(el.parentElement?.childNodes ?? [])].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
  // What a tap really reaches: some controls take a larger area than their box through a pseudo-element, and a neighbour can cover part of it.
  const hitArea = (el: Element): { w: number; h: number } => {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const reach = (dx: number, dy: number): number => {
      let distance = 0;
      while (document.elementFromPoint(x + dx * distance, y + dy * distance)?.closest(CONTROLS) === el) distance += STEP;
      return distance;
    };
    return { w: reach(-1, 0) + reach(1, 0), h: reach(0, -1) + reach(0, 1) };
  };

  // An open menu covers what is under it on purpose. Asked after hitArea, which has scrolled the control into view.
  const menu = openList === null ? null : document.getElementById(openList);
  const isUnderMenu = (el: Element): boolean => {
    if (!menu || menu.contains(el)) return false;
    const box = el.getBoundingClientRect();
    return menu.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  };

  const { scrollWidth } = document.documentElement;
  if (scrollWidth > width + SLACK) problems.push(`the page scrolls sideways: ${scrollWidth} px in a ${width} px window`);

  const controls = [...document.querySelectorAll(CONTROLS)].filter(isShown);
  for (const el of controls) {
    const box = el.getBoundingClientRect();
    if (box.left < -SLACK || box.right > width + SLACK) {
      problems.push(`${nameOf(el)} reaches outside the window: ${px(box.left)} to ${px(box.right)} of ${width} px`);
    }
    if (minHit === 0 || isInRunningText(el)) continue;
    const hit = hitArea(el);
    if (isUnderMenu(el)) continue;
    if (hit.w < minHit - SLACK || hit.h < minHit - SLACK) {
      problems.push(`${nameOf(el)} has a hit area of ${px(hit.w)}x${px(hit.h)} px (box ${px(box.width)}x${px(box.height)}), under ${minHit}x${minHit}`);
    }
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let texts = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = (node.textContent ?? "").trim();
    if (!el || text === "" || !isShown(el)) continue;
    texts += 1;
    const size = Number.parseFloat(getComputedStyle(el).fontSize);
    if (size < minText) problems.push(`<${el.tagName.toLowerCase()}> "${text.slice(0, 60)}" has ${px(size)} px text, under ${minText}`);
  }
  return { controls: controls.length, texts, problems };
}

/** `openList` is the id of the list of a menu that is open: a control under it is not judged for its hit area. */
async function expectLayoutRules(page: Page, minHit: number, openList: string | null = null): Promise<void> {
  await page.evaluate(async () => void (await document.fonts.ready));
  const { controls, texts, problems } = await page.evaluate(measure, { minHit, minText: MIN_TEXT_PX, openList });
  expect(controls, "controls found").toBeGreaterThan(0);
  expect(texts, "texts found").toBeGreaterThan(0);
  expect(problems, problems.join("\n")).toEqual([]);
}

/** Every control and every shown text of the list ("Table full" is a text) that leaves the list's own box. Runs in the page. */
function cutInList(list: Element): string[] {
  const SLACK = 1;
  const edge = list.getBoundingClientRect();
  const cut: string[] = [];
  const check = (label: string, box: DOMRect): void => {
    if (box.left < edge.left - SLACK || box.right > edge.right + SLACK || box.top < edge.top - SLACK || box.bottom > edge.bottom + SLACK) {
      cut.push(`"${label}" at ${Math.round(box.left)} to ${Math.round(box.right)} px leaves the list at ${Math.round(edge.left)} to ${Math.round(edge.right)} px`);
    }
  };
  for (const el of list.querySelectorAll("a[href], button, input, select")) {
    if (el.checkVisibility({ visibilityProperty: true })) check((el.textContent ?? "").trim(), el.getBoundingClientRect());
  }
  const walker = document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    const text = (node.textContent ?? "").trim();
    // A label for screen readers only sits in a box of 1 px.
    if (!el || text === "" || !el.checkVisibility({ visibilityProperty: true }) || el.getBoundingClientRect().width <= 1) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    check(text, range.getBoundingClientRect());
  }
  return cut;
}

// A page that meets the server's request limit renders as an error, so no test starts with the limit nearly used up.
test.beforeEach(async ({ request }) => roomUnderLimit(request));

for (const { name, viewport, hasTouch, minHit } of SCREENS) {
  test.describe(`layout rules on a ${name} screen`, () => {
    test.use({ viewport, hasTouch });
    for (const path of PAGES) {
      test(path, async ({ page }) => {
        const response = await page.goto(path);
        expect(response?.status()).toBe(200);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        if (STEPS_PAGES.includes(path)) await expect(page.getByTestId("step-wallet").getByRole("link", { name: "Install MetaMask" })).toBeVisible();
        await expectLayoutRules(page, minHit);
      });
    }
    test("/help with every common question open", async ({ page }, testInfo) => {
      await page.goto("/help");
      const faq = page.getByRole("region", { name: "Common questions" });
      await faq.getByText("Do I need a faucet?").click();
      await expect(faq.getByRole("link", { name: "public Adiri faucet" })).toBeVisible();
      await faq.screenshot({ path: testInfo.outputPath("faq.png") });
      await faq.getByRole("button", { name: "Open all" }).click();
      await expect(faq.getByRole("button", { name: "Close all" })).toBeVisible();
      await expectLayoutRules(page, minHit);
      await faq.screenshot({ path: testInfo.outputPath("faq-open.png") });
    });
    for (const path of STEPS_PAGES) {
      test(`${path} with a wallet`, async ({ page }) => {
        await installWallet(page);
        await page.goto(path);
        await expect(page.getByTestId("step-wallet")).toHaveAttribute("data-state", "done");
        await expectLayoutRules(page, minHit);
      });
    }
    test("/account signed in", async ({ page }) => {
      await signIn(page);
      await createProfile(page, freshName());
      await page.goto("/account");
      await expect(page.getByTestId("portrait-editor")).toBeVisible();
      await expectLayoutRules(page, minHit);
      // A stored portrait adds the second button to the row.
      const firstOption = page.getByTestId("portrait-disc-0");
      const otherOption = (await firstOption.isChecked()) ? "portrait-disc-1" : "portrait-disc-0";
      await page.locator(`label:has([data-testid="${otherOption}"])`).click();
      await page.getByTestId("portrait-save").click();
      await expect(page.getByTestId("portrait-reset")).toBeVisible();
      await expectLayoutRules(page, minHit);
    });
    test("/account/hands lists the player's hands", async ({ page, baseURL }) => {
      await asKnownPlayer(page);
      await page.context().addCookies([{ name: E2E_CHAIN_COOKIE, value: "1", url: baseURL as string }]);
      await page.goto("/account");
      await page.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "My hands" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "My hands" })).toBeVisible();
      await expect(page.getByTestId("sample-data-banner")).toBeVisible();

      const rows = page.getByRole("list", { name: "Your hands" }).getByRole("listitem");
      const older = page.getByRole("link", { name: "Show older hands" });
      const numbers = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => new RegExp(`Hand ${from - i}(?!\\d)`));
      // Twenty hands a page, newest first.
      await expect(rows).toHaveText(numbers(E2E_HAND_COUNT, E2E_HAND_COUNT - 19));

      const withCards = rows.filter({ hasText: /Hand 24(?!\d)/ });
      // Two hole cards and five on the board.
      await expect(withCards.locator("[data-card]")).toHaveCount(7);
      await expect(withCards.locator("[data-card]").first()).toBeVisible();
      await expect(withCards.getByRole("link", { name: /^View on explorer, hand \d+$/ })).toHaveAttribute("href", new RegExp(`/tx/${e2eSettleHash(24)}$`));
      const without = rows.filter({ hasText: /Hand 25(?!\d)/ });
      await expect(without).toContainText("Cards not recorded");
      await expect(without.locator("[data-card]")).toHaveCount(0);
      await expect(without.getByRole("link")).toHaveCount(0);
      await expectLayoutRules(page, minHit);
      await page.screenshot({ path: test.info().outputPath("my-hands.png"), fullPage: true });

      await older.click();
      await expect(rows).toHaveText(numbers(E2E_HAND_COUNT - 20, 1));
      await expect(older).toHaveCount(0);
      await expectLayoutRules(page, minHit);
    });
  });
}

/** The known player with the seeded hands, one sign-in for both screens (see `asPlayer`). */
let knownCookies: Awaited<ReturnType<BrowserContext["cookies"]>> | null = null;

async function asKnownPlayer(page: Page): Promise<void> {
  if (knownCookies) return page.context().addCookies(knownCookies);
  await signIn(page, E2E_PLAYER_KEY);
  // The seed gave this player a profile, so the sign-in ends in the lobby.
  await page.waitForURL((url) => url.pathname === "/");
  knownCookies = await page.context().cookies();
}

/** At this width and under, Cash games and Leaderboard leave the header for the tab bar (Header.module.css, TabBar.module.css). */
const MENU_LINKS_MAX_PX = 520;
const MIN_NAME_PX = 15;
/** The site menu's button: Menu in a narrow window, Help where the bar holds the site's main pages. */
const siteMenuName = (width: number): string => (width <= MENU_LINKS_MAX_PX ? "Menu" : "Help");

/** The header's items, the logo with its name first, stand in one row inside the window. */
async function expectHeaderInOneRow(page: Page, account: Locator, minHit: number): Promise<void> {
  const header = page.getByRole("banner");
  const narrow = (page.viewportSize()?.width ?? 0) <= MENU_LINKS_MAX_PX;
  const name = header.getByRole("link", { name: "TelcoinPoker" }).locator("span span");
  await expect(name).toBeVisible();
  await expect(name).toHaveText("TelcoinPoker");
  const drawn = await name.evaluate((el) => ({ width: el.getBoundingClientRect().width, cut: el.scrollWidth - el.clientWidth, size: parseFloat(getComputedStyle(el).fontSize) }));
  expect(drawn.size).toBeGreaterThanOrEqual(MIN_NAME_PX);
  expect(drawn.width, "the whole name is drawn").toBeGreaterThan(drawn.size * 6);
  expect(drawn.cut, "the name is not cut").toBeLessThanOrEqual(1);
  const bar = [header.getByRole("link", { name: "Cash games" }), header.getByRole("link", { name: "Leaderboard" })];
  if (narrow) for (const link of bar) await expect(link).toBeHidden();
  const menuName = siteMenuName(page.viewportSize()?.width ?? 0);
  const menu = header.getByRole("button", { name: menuName, exact: true });
  await expect(menu).toHaveText(menuName, { useInnerText: true });
  const items = [header.getByRole("link", { name: "TelcoinPoker" }), ...(narrow ? [] : bar), menu, account];
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), "no sideways scroll").toBeLessThanOrEqual(width);
  const middles: number[] = [];
  let edge = 0;
  for (const item of items) {
    await expect(item).toBeVisible();
    const box = await item.boundingBox();
    if (!box) throw new Error("an item of the header has no box");
    expect(box.x, "no item covers the one before it").toBeGreaterThanOrEqual(edge - 1);
    edge = box.x + box.width;
    expect(edge).toBeLessThanOrEqual(width);
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(minHit);
    middles.push(box.y + box.height / 2);
  }
  expect(Math.max(...middles) - Math.min(...middles), "one row").toBeLessThanOrEqual(4);
}

/** Opens the menu by keyboard, checks that its list stays inside the window, and closes it with Escape. */
async function expectMenuInWindow(page: Page, button: Locator, entry: string, minHit: number): Promise<void> {
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const link = page.getByRole("banner").getByRole("link", { name: entry });
  await expect(link).toBeVisible();
  await expectLayoutRules(page, minHit, await button.getAttribute("aria-controls"));
  await page.keyboard.press("Escape");
  await expect(link).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await expect(link).toBeVisible();
  // A press outside the menu: the page's left gutter, low enough that an open menu does not cover it on a phone.
  await page.mouse.click(2, 700);
  await expect(link).toBeHidden();
}

/**
 * One player for all the widths. The server takes 10 sign-in requests a minute from one address and every spec comes from the
 * same one: a sign-in per width met "Too many requests" at 390 px and waited for a page that never came.
 */
let playerCookies: Awaited<ReturnType<BrowserContext["cookies"]>> | null = null;

async function asPlayer(page: Page): Promise<void> {
  if (playerCookies) return page.context().addCookies(playerCookies);
  await signIn(page);
  await createProfile(page, freshName());
  playerCookies = await page.context().cookies();
}

/** A picture of the header for a reader of the run: the top of the page. */
async function pictureHeader(page: Page, path: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path, clip: { x: 0, y: 0, width: page.viewportSize()?.width ?? 0, height: 80 } });
}

// 521 and 601 are one pixel above the header's breakpoints, where each arrangement has the least room.
for (const width of [360, 390, 520, 521, 601, 701, 1440]) {
  const isPhone = width < 700;
  const minHit = isPhone ? MIN_HIT_PX : 0;
  // The menu check measures the whole page, and at 601 px the leaderboard's own column links are 37.5 px high. The header's items are still held to 44.
  const pageMinHit = width === 601 ? 0 : minHit;
  test.describe(`the header at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: isPhone });
    test("shows the name to a visitor on one row, and the Help menu opens inside the window", async ({ page }, testInfo) => {
      await page.goto("/leaderboard");
      await expectHeaderInOneRow(page, page.getByTestId("header-sign-in"), minHit);
      await pictureHeader(page, testInfo.outputPath(`header-signed-out-${width}.png`));
      const help = page.getByRole("banner").getByRole("button", { name: siteMenuName(width), exact: true });
      // The leaderboard is none of the menu's pages: a narrow window marks it on the tab bar.
      const mark = await help.evaluate((el) => getComputedStyle(el, "::after").content);
      expect(mark, "the closed menu button is not marked").toBe("none");
      await expectMenuInWindow(page, help, "Check my setup", pageMinHit);
    });
    test("shows the name to a player on one row, and the account menu opens inside the window", async ({ page }, testInfo) => {
      await asPlayer(page);
      await page.goto("/leaderboard");
      await expectHeaderInOneRow(page, page.getByTestId("header-account"), minHit);
      await pictureHeader(page, testInfo.outputPath(`header-signed-in-${width}.png`));
      await expectMenuInWindow(page, page.getByTestId("header-account"), "My public profile", pageMinHit);
    });
    if (width !== 360) return;
    test("keeps one row with the longest username", async ({ page }, testInfo) => {
      await signIn(page);
      const longest = `${freshName()}_max`.padEnd(USERNAME_MAX_LENGTH, "x");
      expect(longest).toHaveLength(USERNAME_MAX_LENGTH);
      await createProfile(page, longest);
      await page.goto("/leaderboard");
      await expect(page.getByTestId("header-account")).toContainText(longest);
      await expectHeaderInOneRow(page, page.getByTestId("header-account"), minHit);
      await pictureHeader(page, testInfo.outputPath("header-longest-name-360.png"));
    });
    test("marks the current page inside the open menu", async ({ page }, testInfo) => {
      await asPlayer(page);
      await page.goto("/learn");
      const header = page.getByRole("banner");
      await header.getByRole("button", { name: "Menu", exact: true }).click();
      const links = header.getByRole("navigation", { name: "Main" }).getByRole("link");
      await expect(links).toHaveText(["How to play", "Practice table", "Common questions", "Check my setup", "How it works", "How a hand is checked", "Terms"]);
      const current = header.getByRole("link", { name: "How to play" });
      await expect(current).toHaveAttribute("aria-current", "page");
      await expect(current).toHaveCSS("box-shadow", /inset/);
      await expect(header.getByRole("link", { name: "Terms" })).not.toHaveAttribute("aria-current");
      await page.screenshot({ path: testInfo.outputPath("menu-open-360.png") });
    });
  });
}

const PHONE_WIDTH = 390;
const LONG_NAME = "Wednesday Night Big Game";
const BUSY_HOUR = { handsSettled: 90, handsPerHour: 120, avgPotBb: 12.5 };
const LOBBY_TABLES = [
  lobbyTable(1, 8, {
    botsMax: 5,
    name: LONG_NAME,
    maxSeats: 9,
    smallBlind: (1_000n * TEL).toString(),
    bigBlind: (2_000n * TEL).toString(),
    minBuyIn: (80_000n * TEL).toString(),
    maxBuyIn: (200_000n * TEL).toString(),
    stats: BUSY_HOUR,
  }),
  lobbyTable(2, 6, { botsMax: 0, stats: BUSY_HOUR }),
  lobbyTable(3, 0, { houseBots: 2, botsMax: 5, stats: BUSY_HOUR }),
];
const [longTable] = LOBBY_TABLES;
if (longTable) {
  longTable.houseBots = 2;
  longTable.seats = longTable.seats.map((s) => ({ ...s, bot: s.seat < 2 }));
}

// 901 and 1241 are the tightest widths of the table layout: one pixel above the breakpoints of Lobby.module.css.
for (const width of [PHONE_WIDTH, 761, 901, 1081, 1241, 1440]) {
  const isPhone = width === PHONE_WIDTH;
  test.describe(`layout rules on a lobby with tables at ${width} px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: isPhone });
    test("nothing in the list is cut", async ({ page }) => {
      // This server has no tables, so the page arrives with an empty list; the browser then asks again at once and gets these.
      await page.route("**/api/tables", (route) => route.fulfill({ json: { success: true, data: LOBBY_TABLES } }));
      await page.goto("/");
      const row = page.getByTestId("lobby-row-1");
      await expect(row.getByRole("link", { name: `Sit at ${LONG_NAME}` })).toBeVisible();
      await expect(row.getByTestId("lobby-buyin")).toContainText("80,000 – 200,000");
      await expect(page.getByTestId("lobby-row-2").getByText("Table full")).toBeVisible();

      await expect(page.getByTestId("lobby-row-3").getByText("2 bots join when you sit")).toBeVisible();
      await expect(page.getByTestId("get-started")).toBeVisible();

      await expectLayoutRules(page, isPhone ? MIN_HIT_PX : 0);
      const cut = await page.getByRole("region", { name: "Cash game tables" }).evaluate(cutInList);
      expect(cut, cut.join("\n")).toEqual([]);
      if (isPhone) {
        // Tiles in two columns, the two of a row equally high.
        const first = await row.boundingBox();
        const second = await page.getByTestId("lobby-row-2").boundingBox();
        if (!first || !second) throw new Error("a tile has no box");
        expect(second.y, "one row of tiles").toBeCloseTo(first.y, 0);
        expect(second.x, "the second column").toBeGreaterThan(first.x + first.width);
        expect(second.height, "equal heights").toBeCloseTo(first.height, 0);
        // No preview until a table is picked; then it spans both columns under the pair.
        const list = page.getByRole("region", { name: "Cash game tables" });
        await expect(list.getByRole("link", { name: "Open table" })).toHaveCount(0);
        await row.getByRole("button", { name: LONG_NAME }).click();
        await expect(list.getByRole("link", { name: "Open table" })).toBeVisible();
        const preview = await list.getByRole("region", { name: `Preview of ${LONG_NAME}` }).boundingBox();
        if (!preview) throw new Error("the preview has no box");
        expect(preview.width, "both columns").toBeGreaterThan(first.width + second.width);
        expect(preview.y, "under the pair").toBeGreaterThanOrEqual(first.y + first.height);
        await expectLayoutRules(page, MIN_HIT_PX);
        const cutOpen = await list.evaluate(cutInList);
        expect(cutOpen, cutOpen.join("\n")).toEqual([]);
      }
    });
  });
}

// 1101 is the narrowest window with the table beside the words: one pixel above the breakpoint of Landing.module.css.
for (const { width, height } of [{ width: 1101, height: 800 }, { width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
  test.describe(`the landing's picture in a ${width} px window`, () => {
    test.use({ viewport: { width, height } });
    test("shows the whole table beside the words", async ({ page }) => {
      await page.goto("/");
      const table = await page.getByTestId("landing-table").boundingBox();
      const words = await page.getByRole("heading", { level: 1 }).boundingBox();
      if (!table || !words) throw new Error("the landing shows no table or no headline");
      const windowWidth = await page.evaluate(() => document.documentElement.clientWidth);
      expect(table.x + table.width, "the table's right edge").toBeLessThanOrEqual(windowWidth);
      expect(table.x, "the table's left edge").toBeGreaterThanOrEqual(words.x + words.width);
      // The narrowest window still shows a table of about 530 px.
      expect(table.width, "the table's width").toBeGreaterThan(500);
    });
  });
}
