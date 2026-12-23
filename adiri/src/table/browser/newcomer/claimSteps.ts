// Step 8b, fork run only: the heads-up table holds the newcomer and its bot, so it is full. A second wallet takes the bot's
// seat through the page: it asks while a hand is in play, and the page buys in by itself once the server holds the seat.
import type { Locator, Page } from "@playwright/test";
import type { Address } from "viem";
import { loadAllArtifacts } from "../../artifacts.js";
import { fetchRunLogs, takeSnapshot, txOf } from "../../auditFetch.js";
import type { ChainLog } from "../../auditTypes.js";
import { handIsOver, openHandId, seatedAt, settlementOf } from "../chainView.js";
import { perform } from "../act.js";
import { typedAmount } from "../display.js";
import { clickWhenEnabled, dismissKeyPrompt, leaveTable, renewSessionKeyIfAsked } from "../onboard.js";
import { PHONE_CONTEXT, press } from "../phone.js";
import { sleep, waitUntil, type Player } from "../player.js";
import { snapshotOf, type PageSnap } from "../snapshot.js";
import { openPage, type Ctx, type TableInfo } from "./context.js";
import { waitStep } from "./lobbySteps.js";
import { botsGone, openTableAt, sitWithBots, waitProven } from "./playSteps.js";

const STEP_MS = 90_000;
const HANDS_MS = 4 * 60_000;
const LOBBY_TEXT = "Full · 1 bot seat you can take";

export const CLAIM_PAGES = ["claim-1440x900", "claim-phone-390x844"] as const;
const [DESKTOP, PHONE] = CLAIM_PAGES;

interface Turn {
  snap: PageSnap;
  hand: string;
  seat: number;
}

async function turnOf(p: Player, table: TableInfo): Promise<Turn | null> {
  const snap = await snapshotOf(p.page);
  const mine = snap.seats.find((s) => s.mine);
  const hand = snap.hand !== null && snap.hand !== "none" ? snap.hand : null;
  const barUp = snap.bar.fold || snap.bar.check || snap.bar.call;
  if (mine === undefined || hand === null || !barUp || snap.bar.pending || (await handIsOver(table.reader, BigInt(hand)))) return null;
  return { snap, hand, seat: mine.n };
}

/** Check, else fold: nobody can lose a stack, so the bot still sits in its seat when the hand ends. */
async function act(p: Player, table: TableInfo, turn: Turn): Promise<void> {
  const env = { reader: table.reader, bigBlind: table.bigBlind, handId: BigInt(turn.hand), seat: turn.seat, latenciesMs: [], rng: Math.random };
  await perform(p, { kind: turn.snap.bar.check ? "check" : "fold" }, turn.snap, env);
}

const nextTurn = (p: Player, table: TableInfo): Promise<Turn> =>
  waitUntil(`table ${table.id}: the newcomer's turn`, STEP_MS, async () => (await turnOf(p, table)) ?? undefined);

/** The button must be on screen when the layout is read, or the reading says nothing about it. */
async function seeButton(page: Page, button: Locator, what: string): Promise<void> {
  await button.waitFor({ state: "visible", timeout: STEP_MS });
  const box = await button.boundingBox();
  const view = page.viewportSize();
  if (box === null || view === null || box.x < 0 || box.y < 0 || box.x + box.width > view.width || box.y + box.height > view.height) {
    throw new Error(`${what}: the Take this seat button is not on screen (${JSON.stringify(box)})`);
  }
  const covered = await button.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [0.05, 0.5, 0.95].filter((x) => [0.15, 0.5, 0.85].some((y) => !el.contains(el.ownerDocument.elementFromPoint(r.left + r.width * x, r.top + r.height * y)))).length;
  });
  if (covered > 0) throw new Error(`${what}: something lies over the Take this seat button`);
}

/** The phone shows the bot's tag on the avatar; the layout check does not measure it, and the button must not push it off the felt. */
async function seeBotTag(page: Page, seat: number): Promise<void> {
  const tag = await page.getByTestId(`seat-${seat}-bot-badge`).boundingBox();
  const felt = await page.getByTestId("stage").boundingBox();
  if (tag === null || felt === null || tag.y < felt.y) throw new Error(`the BOT tag of seat ${seat} is above the felt: tag ${JSON.stringify(tag)}, stage ${JSON.stringify(felt)}`);
}

async function lobbyRowSays(ctx: Ctx, page: Page, table: TableInfo, name: string): Promise<void> {
  await page.goto(`${ctx.site}/`);
  const row = page.getByTestId(`lobby-row-${table.id}`);
  let last = "";
  await waitUntil(`${name}: the lobby row of table ${table.id} to read "${LOBBY_TEXT}"`, STEP_MS, async () => {
    last = (await row.count()) > 0 ? ((await row.textContent()) ?? "") : "no row";
    return last.includes(LOBBY_TEXT) ? true : undefined;
  }).catch((error: unknown) => {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; it reads "${last}"`);
  });
  await ctx.layout.lobby({ name, page }, "lobby, a full table with a bot seat");
  await ctx.shot(`11a-lobby-bot-seat-${name}`, page);
}

/** Signs the second wallet in and renews its session key while the table is still empty, so no bot joins for it. */
async function prepare(ctx: Ctx, table: TableInfo): Promise<Player> {
  const { player } = await ctx.probe();
  await player.page.goto(`${ctx.site}/`);
  await waitStep(player.page, "wallet", "done");
  await player.page.getByTestId("step-signIn").getByTestId("login-button").click();
  await waitStep(player.page, "signIn", "done");
  await openTableAt(ctx, table, player);
  await renewSessionKeyIfAsked(player);
  await waitProven(player, table);
  return player;
}

/** The same browser identity on a phone: the sign-in cookie and the session key are copied over. */
async function phoneOf(ctx: Ctx, player: Player): Promise<Page> {
  const storageState = await player.page.context().storageState();
  const page = await openPage(ctx.browser, ctx.mode, { ...PHONE_CONTEXT, storageState }, true);
  await player.wallet.install(page);
  return page;
}

interface Removal {
  amount: bigint;
  bot: Address;
}

/** The bot's removal as the chain has it: a `removeSeat`, and its stack in the bot's own lobby balance. */
async function removalOf(ctx: Ctx, table: TableInfo, seat: number, after: bigint): Promise<Removal> {
  const { deployment } = table.reader;
  const logs = await fetchRunLogs(ctx.client, deployment);
  const ofSeat = (l: ChainLog): boolean => Number(l.args.table) === table.id && Number(l.args.seat) === seat;
  const paid = logs.find((l) => l.name === "SeatPaid" && ofSeat(l) && l.blockNumber > after);
  if (paid === undefined) throw new Error(`table ${table.id}: no SeatPaid for seat ${seat} after the claim`);
  const tx = await txOf(ctx.client, paid.txHash, loadAllArtifacts().HandLedger.abi);
  if (tx.fn !== "removeSeat") throw new Error(`table ${table.id}: seat ${seat} was paid by ${tx.fn}, not removeSeat`);
  const bot = paid.args.owner as Address;
  const amount = paid.args.amount as bigint;
  const credit = logs.find((l) => l.name === "CreditedFromTable" && l.txHash === paid.txHash);
  if (credit === undefined || credit.args.owner !== bot || credit.args.amount !== amount) throw new Error(`table ${table.id}: removeSeat ${paid.txHash} did not credit the bot's ${amount} wei`);
  const lobbyAt = async (block: bigint): Promise<bigint> => (await takeSnapshot(ctx.client, deployment, [bot], "claim", block)).lobby[0] as bigint;
  const rose = (await lobbyAt(paid.blockNumber)) - (await lobbyAt(paid.blockNumber - 1n));
  if (amount === 0n || rose !== amount) throw new Error(`table ${table.id}: the bot's lobby balance rose by ${rose} wei, its stack was ${amount} wei`);
  return { amount, bot };
}

/** Both players act until a hand after `after` settles with both of them in it. */
async function playWithBoth(ctx: Ctx, table: TableInfo, players: readonly Player[], seats: readonly number[], after: bigint): Promise<bigint> {
  const seen = new Set<string>();
  const until = Date.now() + HANDS_MS;
  for (;;) {
    if (Date.now() > until) throw new Error(`table ${table.id}: no hand with the second wallet settled (hands seen: ${[...seen].join(", ")})`);
    for (const p of players) {
      const turn = await turnOf(p, table);
      if (turn === null) continue;
      seen.add(turn.hand);
      await act(p, table, turn);
    }
    for (const id of seen) {
      if (BigInt(id) <= after) continue;
      const settled = await settlementOf(table.reader, BigInt(id));
      if (settled !== null && seats.every((s) => settled.seatNumbers.includes(s))) return BigInt(id);
    }
    await sleep(200);
  }
}

export async function claimSeatStep(ctx: Ctx, table: TableInfo): Promise<void> {
  const newcomer = ctx.newcomer;
  const second = await prepare(ctx, table);
  const desktop = second.page;

  await openTableAt(ctx, table);
  const ownSeat = await sitWithBots(ctx, table);
  const botSeat = (await snapshotOf(newcomer.page)).seats.find((s) => s.bot)?.n;
  if (botSeat === undefined) throw new Error(`table ${table.id}: no bot seat on the newcomer's page`);
  const takeOn = (page: Page): Locator => page.getByTestId(`seat-${botSeat}`).getByTestId("take-seat-button");

  await lobbyRowSays(ctx, desktop, table, DESKTOP);
  const phone = await phoneOf(ctx, second);
  await lobbyRowSays(ctx, phone, table, PHONE);
  await phone.goto(`${ctx.site}/table/${table.id}`);
  await seeButton(phone, takeOn(phone), "phone");
  await dismissKeyPrompt({ ...second, page: phone });
  await seeBotTag(phone, botSeat);
  await ctx.layout.page({ name: PHONE, page: phone }, "a bot's seat offered");
  await ctx.shot("11b-take-seat-phone", phone);

  // A turn that waited while the pages loaded is played first, so the claim's hand has its whole turn time ahead of it.
  const pending = await turnOf(newcomer, table);
  if (pending !== null) await act(newcomer, table, pending);
  const turn = await nextTurn(newcomer, table);
  const handId = BigInt(turn.hand);
  // With a hand in play the bot's cards and action tag are up too.
  await seeButton(phone, takeOn(phone), "phone, hand in play");
  await seeBotTag(phone, botSeat);
  await ctx.layout.page({ name: PHONE, page: phone }, "a bot's seat offered, hand in play");
  await ctx.shot("11b-take-seat-phone-hand", phone);

  await openTableAt(ctx, table, second);
  await seeButton(desktop, takeOn(desktop), "desktop");
  await ctx.layout.page({ name: DESKTOP, page: desktop }, "a bot's seat offered");
  await ctx.shot("11c-take-seat-desktop", desktop);
  await press(desktop, takeOn(desktop));
  const panel = (await desktop.getByTestId("sit-panel").textContent()) ?? "";
  const confirm = ((await desktop.getByTestId("sit-confirm").textContent()) ?? "").trim();
  if (!panel.includes(`Take seat ${botSeat + 1}`) || confirm !== "Take this seat") throw new Error(`the sit panel reads "${panel}" with the button "${confirm}"`);
  await desktop.getByTestId("sit-amount").fill(typedAmount(table.minBuyIn));
  const claimBlock = await ctx.client.getBlockNumber({ cacheTime: 0 });
  await clickWhenEnabled(second, "sit-confirm", "the claim confirmation");

  const line = `Seat ${botSeat + 1} is yours after this hand.`;
  for (const [name, page] of [[DESKTOP, desktop], [PHONE, phone]] as const) {
    await waitUntil(`${name}: "${line}"`, STEP_MS, async () => {
      const status = page.getByTestId("seat-claim-status");
      return (await status.count()) > 0 && (await status.textContent()) === line ? true : undefined;
    }, 100);
    if (!(await page.getByTestId("seat-claim-cancel").isVisible())) throw new Error(`${name}: the waiting line has no Cancel button`);
    await ctx.layout.page({ name, page }, "waiting for the claimed seat");
  }
  await ctx.shot("11d-claim-waiting-desktop", desktop);
  await ctx.shot("11d-claim-waiting-phone", phone);
  if ((await openHandId(table.reader)) !== handId) throw new Error(`table ${table.id}: hand ${handId} was not in play when the claim was waiting`);
  // The phone page is for measuring; the desktop page alone holds the chosen amount and buys in.
  await phone.context().close();

  await act(newcomer, table, turn);
  await waitUntil(`table ${table.id}: hand ${handId} to settle`, HANDS_MS, async () => {
    if ((await settlementOf(table.reader, handId)) !== null) return true;
    const later = await turnOf(newcomer, table);
    if (later !== null) await act(newcomer, table, later);
    return undefined;
  });
  // Nothing is clicked from here to the seat: the page sends the buy-in by itself.
  await waitUntil(`table ${table.id}: the second wallet to be seated`, STEP_MS, async () => ((await seatedAt(table.reader, second.address)).seated ? true : undefined));
  const held = await seatedAt(table.reader, second.address);
  if (held.seat !== botSeat) throw new Error(`table ${table.id}: the second wallet sits at seat ${held.seat}, it claimed seat ${botSeat}`);
  const removal = await removalOf(ctx, table, botSeat, claimBlock);

  const next = await playWithBoth(ctx, table, [newcomer, second], [ownSeat, botSeat], handId);
  if ((await seatedAt(table.reader, removal.bot)).seated) throw new Error(`table ${table.id}: the removed bot is seated again`);
  await ctx.shot("11e-claimed-seat-hand", desktop);

  await leaveTable(second);
  await leaveTable(newcomer);
  for (const p of [newcomer, second]) {
    await waitUntil(`table ${table.id}: both seats to be free`, HANDS_MS, async () => ((await seatedAt(table.reader, p.address)).seated ? undefined : true));
  }
  await second.wallet.settled();
  if (second.wallet.failures.length > 0) throw new Error(`the second wallet's transactions failed: ${second.wallet.failures.join("; ")}`);
  await desktop.context().close();
  if ((await botsGone(ctx, table)) === null) ctx.notChecked.push(`step 8b: that the bots leave table ${table.id}`);
  ctx.ok(`8b. table ${table.id} full with a bot: the lobby read "${LOBBY_TEXT}", a second wallet took the bot's seat ${botSeat} while hand ${handId} was in play, the page said "${line}", hand ${handId} settled, removeSeat paid the bot's ${removal.amount} wei to its lobby balance, the page bought in by itself and hand ${next} settled with both players`);
}
