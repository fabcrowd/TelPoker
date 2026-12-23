// The table votes, driven through the pages the way a person does it: a right-click on a bot, the Votes tab, Yes and No.
import type { Page } from "@playwright/test";
import { handLedgerAbi } from "@telcoinpoker/shared";
import type { ChainReader } from "./chainView.js";
import { ensureDrawerClosed, openDrawerTab } from "./drawer.js";
import { press } from "./phone.js";

const WAIT_MS = 15_000;

export async function bigBlindOf({ client, deployment }: ChainReader): Promise<bigint> {
  const config = await client.readContract({ address: deployment.ledger, abi: handLedgerAbi, functionName: "tableConfig", args: [deployment.table] });
  return config.bigBlind;
}

const barText = async (page: Page): Promise<string> => (await page.getByTestId("vote-bar").textContent({ timeout: WAIT_MS })) ?? "";

/** Waits until the vote bar says `wanted`. */
export async function waitForBar(page: Page, wanted: RegExp): Promise<void> {
  await page.getByTestId("vote-bar").filter({ hasText: wanted }).waitFor({ state: "visible", timeout: WAIT_MS }).catch(async () => {
    throw new Error(`the vote bar never said ${String(wanted)}; it says "${await barText(page).catch(() => "nothing")}"`);
  });
}

export async function startBlindsVote(page: Page, whileOpen: () => Promise<void> = async () => undefined): Promise<void> {
  await openDrawerTab(page, "votes");
  await whileOpen();
  await press(page, page.getByTestId("start-blinds-vote"), { timeout: WAIT_MS });
  await ensureDrawerClosed(page);
}

/** Right-clicks the first bot at the table and chooses the menu's one entry. Returns the seat. */
export async function startBotVoteByRightClick(page: Page, whileOpen: () => Promise<void> = async () => undefined): Promise<number> {
  await ensureDrawerClosed(page);
  const id = await page.locator('[data-testid^="seat-"][data-testid$="-bot"]').first().getAttribute("data-testid", { timeout: WAIT_MS });
  const seat = Number(/^seat-(\d+)-bot$/.exec(id ?? "")?.[1]);
  await page.getByTestId(`seat-${seat}-plate`).click({ button: "right", timeout: WAIT_MS });
  await page.getByTestId("bot-menu").waitFor({ state: "visible", timeout: WAIT_MS });
  await whileOpen();
  await page.getByTestId("bot-menu-remove").click({ timeout: WAIT_MS });
  return seat;
}
