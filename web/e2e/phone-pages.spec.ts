import { expect, test, type Locator, type Page } from "@playwright/test";

const SEEDED_NAME = "river_rat";
/** The longest username the rules allow (16 characters), with wide letters. The seed has none, so the tests write it into the page. */
const LONGEST_NAME = "mmwwmmwwmmwwmmww";
/** A nine-digit chip amount. This server shows TEL and its seed wins far less, so the tests write it into the page. */
const HUGE_FIGURE = "+888,888,888";
const PHONES = [
  // A large phone, above the narrow-phone rules of the leaderboard.
  { width: 430, height: 932 },
  { width: 390, height: 664 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
];
const SIDEWAYS_PHONES = [
  { width: 844, height: 390 },
  { width: 812, height: 375 },
  { width: 740, height: 360 },
  { width: 667, height: 375 },
];
/** The profile's figures: the phones, then both sides of the three-column panel's breakpoint. */
const PROFILE_SIZES = [...PHONES, { width: 701, height: 900 }, { width: 844, height: 390 }, { width: 901, height: 900 }];
/** The longest net results: nine digits with the sign, on the testnet in chips and on mainnet in TEL with decimals. */
const NET_RESULTS = [`${HUGE_FIGURE} chips`, `${HUGE_FIGURE}.88 TEL`];
const SLACK = 1;
/** The room left between the landing's buttons and the chat bar, so that a browser's own bars do not hide them at once. */
const CHAT_CLEARANCE_PX = 12;
const MIN_HEADER_GAP_PX = 10;
const MIN_TAB_PX = 44;
/** The widest gap between the stacked hero's words and its picture, and what may be left under the picture. */
const HERO_GAP_PX = 30;
const HERO_UNDER_PICTURE_PX = 4;

async function box(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const found = await target.boundingBox();
  if (!found) throw new Error("the element has no box");
  return found;
}

/** Whole on the first screen and not under anything, such as the chat bar pinned to the window's bottom. */
async function expectOnFirstScreen(page: Page, target: Locator, label: string): Promise<void> {
  const { y, height } = await box(target);
  expect(y + height, `${label}: bottom edge`).toBeLessThanOrEqual(page.viewportSize()?.height ?? 0);
  const uncovered = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    // Clear of rounded corners, which a hit test leaves out.
    return [r.top + 2, r.bottom - 2].every((at) => [0.25, 0.75].every((share) => el.contains(document.elementFromPoint(r.left + r.width * share, at))));
  });
  expect(uncovered, `${label}: covered by something else`).toBe(true);
}

async function openLanding(page: Page): Promise<{ picture: Locator; headline: Locator; actions: Locator[] }> {
  await page.goto("/");
  const landing = page.getByTestId("landing");
  const headline = page.getByRole("heading", { level: 1 });
  await expect(headline).toBeVisible();
  await page.evaluate(async () => void (await document.fonts.ready));
  return {
    picture: page.locator("svg", { has: page.getByTestId("landing-table") }),
    headline,
    actions: [landing.getByRole("link", { name: "Take a seat" }), landing.getByRole("link", { name: "Try a practice hand" })],
  };
}

for (const viewport of PROFILE_SIZES) {
  test.describe(`profile figures at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    // At 390 px the chips string fitted before the phone rules too: that size guards against a font grown past its box.
    test("the profile cuts no figure", async ({ page }) => {
      await page.goto(`/players/${SEEDED_NAME}`);
      const value = page.getByTestId("stat-netWei");
      await expect(value).toBeVisible();
      await page.evaluate(async () => void (await document.fonts.ready));
      for (const net of NET_RESULTS) {
        await value.evaluate((el, text) => (el.textContent = text), net);
        for (const stat of ["netWei", "bb100", "hands"]) {
          const { needed, room, oneLine } = await page.getByTestId(`stat-${stat}`).evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return {
              needed: range.getBoundingClientRect().width,
              room: el.getBoundingClientRect().width,
              oneLine: range.getClientRects().length === 1,
            };
          });
          expect(needed, `${stat} with "${net}": text width against its box`).toBeLessThanOrEqual(room + SLACK);
          expect(oneLine, `${stat} with "${net}": on one line`).toBe(true);
        }
      }
    });
  });
}

for (const viewport of [...PHONES, ...SIDEWAYS_PHONES]) {
  test.describe(`phone pages at ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });
    const sideways = viewport.width > viewport.height;

    test("the landing shows its whole picture, headline and buttons", async ({ page }) => {
      const { picture, headline, actions } = await openLanding(page);
      const drawn = await box(picture);
      expect(drawn.x, "the picture's left edge").toBeGreaterThanOrEqual(-SLACK);
      expect(drawn.x + drawn.width, "the picture's right edge").toBeLessThanOrEqual(viewport.width + SLACK);
      await expectOnFirstScreen(page, headline, "headline");
      for (const [i, action] of actions.entries()) await expectOnFirstScreen(page, action, `button ${i + 1}`);

      const hero = await box(page.locator("section[aria-labelledby=landing-title]"));
      if (sideways) {
        // Catches the short-height rules being dropped or loosened.
        expect(hero.height, "the hero's height").toBeLessThanOrEqual(viewport.height);
        const chat = await box(page.getByTestId("lobby-chat"));
        for (const [i, action] of actions.entries()) {
          const { y, height } = await box(action);
          expect(chat.y - (y + height), `button ${i + 1}: room above the chat bar`).toBeGreaterThanOrEqual(CHAT_CLEARANCE_PX);
        }
      } else {
        const words = await box(headline.locator(".."));
        const gap = drawn.y - (words.y + words.height);
        // A picture pinned to the bottom of a fixed hero again would run into the words (at 320 px) or drift away from them.
        expect(gap, "words to picture").toBeGreaterThanOrEqual(0);
        expect(gap, "words to picture").toBeLessThanOrEqual(HERO_GAP_PX);
        // A fixed or minimum height on the hero again (min-height: 738px) would leave a void under the picture.
        expect(hero.y + hero.height - (drawn.y + drawn.height), "hero left under the picture").toBeLessThanOrEqual(HERO_UNDER_PICTURE_PX);
      }
    });

    if (sideways) return;

    test("the tab bar is on screen, its tabs are tall enough to tap, and it covers no footer link", async ({ page }) => {
      await page.goto("/");
      const bar = page.getByRole("navigation", { name: "Tabs" });
      await expect(bar).toBeVisible();
      await page.evaluate(async () => void (await document.fonts.ready));
      const tabs = await bar.getByRole("link").all();
      expect(tabs).toHaveLength(4);
      for (const tab of tabs) expect((await box(tab)).height, "a tab's height").toBeGreaterThanOrEqual(MIN_TAB_PX);
      const top = (await box(bar)).y;
      const chat = await box(page.getByTestId("lobby-chat"));
      expect(chat.y + chat.height, "the chat bar stands on the tab bar").toBeLessThanOrEqual(top + SLACK);

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const links = await page.getByRole("contentinfo").getByRole("link").all();
      expect(links.length, "footer links").toBeGreaterThan(0);
      for (const link of links) {
        const { y, height } = await box(link);
        expect(y + height, "a footer link ends above the tab bar").toBeLessThanOrEqual(top + SLACK);
      }
    });

    test("the leaderboard breaks no name and no figure", async ({ page }) => {
      await page.goto("/leaderboard");
      const row = page.getByTestId("leaderboard-row").first();
      await expect(row).toBeVisible();
      await page.evaluate(async () => void (await document.fonts.ready));
      const link = row.getByRole("link");
      const value = row.getByTestId("leaderboard-value");
      await link.evaluate((el, text) => (el.textContent = text), LONGEST_NAME);
      // Mainnet's longest, with decimals: the longer of the two the cell can get.
      await value.evaluate((el, text) => (el.textContent = text), `${HUGE_FIGURE}.88`);

      const name = await link.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        const cell = el.closest("th")?.getBoundingClientRect();
        const own = el.getBoundingClientRect();
        return { lines, inCell: !!cell && own.right <= cell.right + 1, shown: own.width };
      });
      expect(name.lines, "lines of the name").toBe(1);
      expect(name.inCell, "the name stays in its cell").toBe(true);
      // An ellipsis after two letters would not be a name.
      expect(name.shown, "width left for the name").toBeGreaterThanOrEqual(80);

      const figure = await value.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const cell = el.getBoundingClientRect();
        return { lines: range.getClientRects().length, left: text.left - cell.left, right: cell.right - text.right };
      });
      expect(figure.lines, "lines of the figure").toBe(1);
      expect(figure.left, "figure against the cell's left edge").toBeGreaterThanOrEqual(0);
      expect(figure.right, "figure against the cell's right edge").toBeGreaterThanOrEqual(0);

      const headers = page.getByTestId("leaderboard-table").locator("thead th");
      const [rank, player] = await Promise.all(
        [0, 1].map((i) =>
          headers.nth(i).evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const { left, right } = range.getBoundingClientRect();
            return { left, right };
          }),
        ),
      );
      expect((player?.left ?? 0) - (rank?.right ?? 0), "gap between the Rank and Player headers").toBeGreaterThanOrEqual(MIN_HEADER_GAP_PX);

      // Rank, player, one number: a compact row that is still a full tap target.
      const whole = await box(row);
      expect(whole.height, "row height").toBeLessThanOrEqual(52 + SLACK);
      expect(whole.height, "row height").toBeGreaterThanOrEqual(44);
      const drawn = await row.locator("th > div > span:last-child").boundingBox();
      expect(drawn?.width ?? 0, "width of the values that are only read out").toBeLessThanOrEqual(1);
    });

    // The "You" tag sits in the same place, so this covers its row too.
    if (viewport.width <= 360) {
      test("a tagged leaderboard row keeps a readable name", async ({ page }) => {
        await page.goto("/leaderboard");
        const row = page.getByTestId("leaderboard-row").first();
        await expect(row).toBeVisible();
        await page.evaluate(async () => void (await document.fonts.ready));
        const link = row.getByRole("link");
        await link.evaluate((el, text) => (el.textContent = text), LONGEST_NAME);
        await row.getByTestId("leaderboard-value").evaluate((el, text) => (el.textContent = text), `${HUGE_FIGURE}.88`);
        // The seed has no house bot and nobody is signed in, so the test adds the tag as BotTag renders it, after the link.
        await link.evaluate((el) => {
          const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
          const className = rules.map((rule) => /^\.([\w-]*botTag[\w-]*)$/.exec((rule as CSSStyleRule).selectorText ?? "")?.[1]).find(Boolean);
          if (!className) throw new Error("the page has no style for the bot tag");
          const tag = document.createElement("span");
          tag.className = className;
          tag.textContent = "BOT";
          tag.dataset.testid = "added-tag";
          el.after(tag);
        });

        const name = await box(link);
        const tag = await box(row.getByTestId("added-tag"));
        const whole = await box(row);
        const figure = await box(row.getByTestId("leaderboard-value"));
        expect(name.width, "width left for the name").toBeGreaterThanOrEqual(80);
        expect(tag.y, "tag below the row's top").toBeGreaterThanOrEqual(whole.y);
        expect(tag.y + tag.height, "tag above the row's bottom").toBeLessThanOrEqual(whole.y + whole.height);
        expect(tag.x, "tag right of the row's left edge").toBeGreaterThanOrEqual(whole.x);
        expect(tag.x + tag.width, "tag short of the figure's cell").toBeLessThanOrEqual(figure.x);
        const apart = tag.x >= name.x + name.width || tag.y >= name.y + name.height - SLACK;
        expect(apart, "tag beside or below the name, not over it").toBe(true);
      });
    }
  });
}

test.describe("what is pinned above the tab bar at 390x844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const tabBarTop = async (page: Page): Promise<number> => (await box(page.getByRole("navigation", { name: "Tabs" }))).y;

  test("the leaderboard's pinned row of the player ends above it", async ({ page }) => {
    await page.goto("/leaderboard");
    const rows = page.getByTestId("leaderboard-row");
    await expect(rows.first()).toBeVisible();
    await page.evaluate(async () => void (await document.fonts.ready));
    // The seed ranks no signed-in player below the list, so the test adds the pinned row as LeaderboardTable renders it: in its own body.
    await rows.first().evaluate((el) => {
      const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
      const className = rules.map((rule) => /^\.([\w-]*pinned[\w-]*)$/.exec((rule as CSSStyleRule).selectorText ?? "")?.[1]).find(Boolean);
      if (!className) throw new Error("the page has no style for the pinned row");
      const row = el.cloneNode(true) as HTMLElement;
      row.classList.add(className);
      row.dataset.testid = "leaderboard-you";
      const body = document.createElement("tbody");
      body.append(row);
      el.closest("table")?.append(body);
    });

    const { y, height } = await box(page.getByTestId("leaderboard-you"));
    expect(y + height, "the pinned row ends above the tab bar").toBeLessThanOrEqual((await tabBarTop(page)) + SLACK);
  });

  test("the opened lobby chat ends above it", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("lobby-chat-open").click();
    await expect(page.getByTestId("lobby-chat-close")).toBeVisible();
    const { y, height } = await box(page.getByTestId("lobby-chat"));
    expect(y + height, "the chat panel ends above the tab bar").toBeLessThanOrEqual((await tabBarTop(page)) + SLACK);
    expect(y, "the chat panel's top is on screen").toBeGreaterThanOrEqual(0);
  });
});
