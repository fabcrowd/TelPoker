import type { Page } from "@playwright/test";
import { press } from "./phone.js";

const TOGGLE = '[data-testid="toggle-drawer"]';
const DRAWER = '[data-testid="table-drawer"]';
const CLOSE = '[data-testid="drawer-close"]';
const OPEN_WAIT_MS = 5_000;
const POLL_MS = 100;
/** An open drawer must still be open after this long before the runner trusts it. */
const SETTLE_MS = 400;

export type DrawerTab = "cashier" | "receipt" | "votes" | "settings" | "help";

/** Pure: whether the top bar's toggle (its aria-expanded, true only while the Cashier tab shows) says the cashier must still be opened. */
export function drawerNeedsOpening(expanded: string | null): boolean {
  return expanded === "false";
}

const expandedOf = (page: Page): Promise<string | null> => page.locator(TOGGLE).first().getAttribute("aria-expanded", { timeout: 1_000 }).catch(() => null);

/** On a narrow page the toggle is a menu: it reads expanded on any tab and comes back on the tab last used, so the Cashier tab is chosen here. */
async function showCashierTab(page: Page): Promise<void> {
  const tab = page.locator('[data-testid="drawer-tab-cashier"]').first();
  if ((await tab.getAttribute("aria-selected", { timeout: 1_000 }).catch(() => null)) === "false") await press(page, tab, { timeout: OPEN_WAIT_MS });
}

/** Whether the drawer shows, on any tab: "true", "false", or null on a page without it. */
const openOf = (page: Page): Promise<string | null> => page.locator(DRAWER).first().getAttribute("data-open", { timeout: 1_000 }).catch(() => null);

/**
 * The side drawer holds the cashier, the receipt with Verify deck, the settings and the exits, each on its own tab. On a
 * window under 1700 px it is closed once a player sits, and a closed drawer hides its controls. This opens it on the
 * Cashier tab through the top bar's toggle when that tab does not show, and waits until the page says it does. A page
 * without the toggle (not loaded yet) is left alone. Cheap when already there, so a runner calls it right before every
 * click or read inside the cashier; for another tab use openDrawerTab.
 */
export async function ensureDrawerOpen(page: Page): Promise<void> {
  const before = await expandedOf(page);
  if (before === "true") await showCashierTab(page);
  if (!drawerNeedsOpening(before)) return;
  // On another tab the drawer is open already: then this only changes the tab.
  if ((await openOf(page)) !== "true") openedByRunner.add(page);
  // The page also opens and closes the drawer by itself (a seat taken or left, a showdown hold ending), so one click can
  // land just after the page opened it and close it again. Click only while the page says closed, then look again.
  const deadline = Date.now() + OPEN_WAIT_MS;
  while (Date.now() < deadline) {
    const expanded = await expandedOf(page);
    if (expanded === "true") {
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      if ((await expandedOf(page)) === "true") return showCashierTab(page);
      continue;
    }
    if (expanded === "false") await press(page, page.locator(TOGGLE).first(), { timeout: 1_000 }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error("the side drawer did not stay open after the runner opened it");
}

/** Opens the drawer when it is closed and shows the given tab. Call it once before a click there: ensureDrawerOpen would go back to the Cashier tab. */
export async function openDrawerTab(page: Page, tab: DrawerTab): Promise<void> {
  const button = page.locator(`[data-testid="drawer-tab-${tab}"]`).first();
  const selected = await button.getAttribute("aria-selected", { timeout: 1_000 }).catch(() => null);
  if (selected === "true" && (await openOf(page)) === "true") return;
  await ensureDrawerOpen(page);
  await press(page, button, { timeout: OPEN_WAIT_MS });
}

/** Pages whose drawer this runner opened (it was closed on the page's own). A drawer the page opened by itself is never in it. */
const openedByRunner = new WeakSet<Page>();

/** Pure: close the drawer only when the page says it is open and the runner was the one that opened it. */
export function drawerNeedsClosing(open: string | null, openedByTheRunner: boolean): boolean {
  return open === "true" && openedByTheRunner;
}

/**
 * Puts the drawer back as the page had it once the runner no longer needs it, so a film shows what a seated player sees by
 * default. Leaves a drawer alone that the page itself opened. A later ensureDrawerOpen opens it again.
 */
export async function ensureDrawerClosed(page: Page): Promise<void> {
  if (!drawerNeedsClosing(await openOf(page), openedByRunner.has(page))) return;
  await press(page, page.locator(CLOSE).first(), { timeout: OPEN_WAIT_MS }).catch(() => undefined);
  openedByRunner.delete(page);
  const deadline = Date.now() + OPEN_WAIT_MS;
  while (Date.now() < deadline) {
    if ((await openOf(page)) === "false") return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
