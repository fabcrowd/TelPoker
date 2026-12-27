// Step 5b, fork run only: a second newcomer on a phone who never sees the lobby. It opens a table's link, and the page alone
// leads it through sign-in, the free claim, the deposit and a seat. Every amount is the one the page fills in.
import type { Address, Hex } from "viem";
import { lobbyOf, seatedAt } from "../chainView.js";
import { clickWhenEnabled, dismissKeyPrompt, leaveTable } from "../onboard.js";
import { waitUntil, type Player } from "../player.js";
import { PHONE_CONTEXT, press } from "../phone.js";
import type { Ctx, TableInfo } from "./context.js";
import { DIRECT_BUTTON, shown } from "./expect.js";
import { expectNoTransaction } from "./playSteps.js";

const STEP_MS = 90_000;

export interface StraightProof {
  player: Player;
  address: Address;
  claimHash: Hex;
}

async function claimHashOf(p: Player): Promise<Hex> {
  const hash = await p.page.evaluate(async () => {
    const answer = (await (await fetch("/api/faucet", { credentials: "include" })).json()) as { data?: { claim?: { txHash?: string } } };
    return answer.data?.claim?.txHash;
  });
  if (hash === undefined) throw new Error("the faucet shows no claim for the second newcomer");
  return hash as Hex;
}

export async function straightToTable(ctx: Ctx, table: TableInfo, direct = false): Promise<StraightProof> {
  const { player } = await ctx.probe({ phone: true });
  try {
    return await walk(ctx, table, player, direct);
  } catch (error) {
    await ctx.shot("08-phone-failed", player.page);
    throw new Error(`the second newcomer, at ${player.page.url()}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function walk(ctx: Ctx, table: TableInfo, p: Player, direct: boolean): Promise<StraightProof> {
  const { page } = p;
  const at = (id: string) => page.getByTestId(id);
  const shows = (what: string, id: string, wanted: string) =>
    waitUntil(what, STEP_MS, async () => ((await at(id).count()) > 0 && (await at(id).first().textContent())?.includes(wanted) ? true : undefined));

  await page.goto(`${ctx.site}/table/${table.id}`);
  await clickWhenEnabled(p, "connect-button", "the table's sign-in button");
  await page.waitForURL((url) => url.pathname === "/welcome", { timeout: STEP_MS });
  await at("username-input").fill(p.username);
  await shows("the username to be available", "username-availability", "Available");
  await at("country-select").selectOption("US");
  await clickWhenEnabled(p, "welcome-submit", "the profile form's button");
  await page.waitForURL((url) => url.pathname === `/table/${table.id}`, { timeout: STEP_MS });

  const claim = at("prompt-claim").getByRole("button", direct ? { name: DIRECT_BUTTON, exact: true } : { name: /^Claim / });
  await claim.waitFor({ state: "visible", timeout: STEP_MS });
  await ctx.shot("08a-phone-table-claim", page);
  await ctx.layout.page({ name: "straight-phone-390x844", page }, "claim offered");
  // Lying on its side the phone has little height: the claim must still be within reach.
  await page.setViewportSize({ width: 844, height: 390 });
  await claim.scrollIntoViewIfNeeded();
  const box = await claim.boundingBox();
  if (box === null || box.y < 0 || box.y + box.height > 390) throw new Error("the claim button is out of reach on a phone lying on its side");
  await ctx.shot("08a-phone-sideways-claim", page);
  await page.setViewportSize(PHONE_CONTEXT.viewport);
  if (await at("prompt-open-cashier").isVisible()) throw new Error("the prompt sends a player with no chips to the cashier before the claim");
  await press(page, claim);
  if (direct) await claimedIntoLobby(ctx, table, p);
  else await claimedThenDeposited(ctx, table, p);

  await dismissKeyPrompt(p);
  const seat = page.locator('[data-testid^="sit-here-"]:enabled').first();
  await seat.waitFor({ state: "visible", timeout: STEP_MS });
  await press(page, seat);
  await clickWhenEnabled(p, "sit-confirm", "the sit confirmation");
  await waitUntil("the second newcomer to be seated", STEP_MS, async () => ((await seatedAt(table.reader, p.address)).seated ? true : undefined));
  if (direct) await expectNoTransaction(ctx, p);
  await ctx.shot("08e-phone-seated", page);
  const claimHash = await claimHashOf(p);
  await leaveTable(p);
  await waitUntil("the second newcomer's seat to be free", STEP_MS, async () => ((await seatedAt(table.reader, p.address)).seated ? undefined : true));
  await page.context().close();
  ctx.ok(`5b. straight to table ${table.id} on a phone, without the lobby: sign-in, name, free claim${direct ? " by one signature (no deposit, the wallet's nonce 0 when seated)" : ", deposit"} and seat, each from the button the page showed next and with the amounts it filled in`);
  return { player: p, address: p.address, claimHash };
}

/** The one-signature claim: the chips reach the lobby balance, the prompt goes and the seats are offered. */
async function claimedIntoLobby(ctx: Ctx, table: TableInfo, p: Player): Promise<void> {
  const { page } = p;
  await waitUntil("the claim to reach the lobby balance", STEP_MS, async () => ((await lobbyOf(table.reader, p.address)) > 0n ? true : undefined));
  await page.getByTestId("session-key-prompt").waitFor({ state: "hidden", timeout: STEP_MS });
  await ctx.shot("08b-phone-table-claimed", page);
  await ctx.layout.page({ name: "straight-phone-390x844", page }, "chips claimed");
}

/** The claim to the wallet, then the deposit of what the cashier fills in. */
async function claimedThenDeposited(ctx: Ctx, table: TableInfo, p: Player): Promise<void> {
  const { page } = p;
  const at = (id: string) => page.getByTestId(id);
  const shows = (what: string, id: string, wanted: string) =>
    waitUntil(what, STEP_MS, async () => ((await at(id).count()) > 0 && (await at(id).first().textContent())?.includes(wanted) ? true : undefined));
  await shows("the claim to be sent", "prompt-claim", `Sent ${shown(ctx.claimWei)} chips`);
  await at("prompt-open-cashier").waitFor({ state: "visible", timeout: STEP_MS });
  await ctx.shot("08b-phone-table-claimed", page);

  await clickWhenEnabled(p, "prompt-open-cashier", "the prompt's cashier button");
  await waitUntil("the cashier to suggest an amount", STEP_MS, async () => ((await at("add-tel-amount").inputValue()) !== "" ? true : undefined));
  await ctx.shot("08c-phone-cashier", page);
  await ctx.layout.page({ name: "straight-phone-390x844", page }, "cashier before the deposit");
  await press(page, at("add-tel-button"));
  await shows("the cashier to confirm the chips", "add-confirmed", "added to your lobby balance");
  await ctx.shot("08c-phone-chips-added", page);
  await clickWhenEnabled(p, "pick-seat-button", "the cashier's way back to the seats");
  await waitUntil("the seats to be in view", STEP_MS, async () => ((await at("table-drawer").getAttribute("data-open")) === "true" ? undefined : true));
  await ctx.shot("08d-phone-pick-a-seat", page);
  await ctx.layout.page({ name: "straight-phone-390x844", page }, "chips added");
}
