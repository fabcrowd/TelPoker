// The votes that add a bot, and what a players-only table says instead. Every selector and fixed text of these controls is
// here, in one place.
import type { Page } from "@playwright/test";
import { ensureDrawerClosed, openDrawerTab } from "../drawer.js";
import { press } from "../phone.js";
import { waitForBar } from "../voteSteps.js";

const WAIT_MS = 15_000;

export const BOT_VOTE_UI = {
  /** The Votes tab's panel, and in it the button of the section "Add a bot". */
  panel: (page: Page) => page.getByTestId("drawer-panel-votes"),
  addButton: (page: Page) => BOT_VOTE_UI.panel(page).getByRole("button", { name: "Vote to add a bot", exact: true }),
  playersOnly: "This table is for players only.",
  /** The entry of the menu a right-click on an empty seat opens. */
  addHere: (page: Page) => page.getByRole("menuitem", { name: "Vote to add a bot here", exact: true }),
  passed: /Vote passed\. A bot joins the table\./,
};

/** The Votes tab of a players-only table: it says so and offers no vote to add a bot. */
export async function expectPlayersOnly(page: Page, whileOpen: () => Promise<void>): Promise<void> {
  await openDrawerTab(page, "votes");
  await BOT_VOTE_UI.panel(page).getByText(BOT_VOTE_UI.playersOnly).waitFor({ state: "visible", timeout: WAIT_MS });
  if ((await BOT_VOTE_UI.addButton(page).count()) !== 0) throw new Error("a players-only table offers a vote to add a bot");
  await whileOpen();
  await ensureDrawerClosed(page);
}

/** Starts the vote in the Votes tab. With one person seated it passes at once. */
export async function addBotByTab(page: Page, whileOpen: () => Promise<void> = async () => undefined): Promise<void> {
  await openDrawerTab(page, "votes");
  await whileOpen();
  await press(page, BOT_VOTE_UI.addButton(page), { timeout: WAIT_MS });
  await ensureDrawerClosed(page);
  await waitForBar(page, BOT_VOTE_UI.passed);
}

/** Right-clicks the empty seat and votes a bot into it. */
export async function addBotAt(page: Page, seat: number, whileOpen: () => Promise<void> = async () => undefined): Promise<void> {
  await ensureDrawerClosed(page);
  await page.getByTestId(`seat-${seat}-plate`).click({ button: "right", timeout: WAIT_MS });
  await BOT_VOTE_UI.addHere(page).waitFor({ state: "visible", timeout: WAIT_MS });
  await whileOpen();
  await BOT_VOTE_UI.addHere(page).click({ timeout: WAIT_MS });
  await waitForBar(page, BOT_VOTE_UI.passed);
}
