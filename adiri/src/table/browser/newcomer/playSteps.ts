// Steps 6 to 9: the newcomer sits without bots and with bots, plays, leaves and takes its money home.
import { handIsOver, lobbyOf, openHandId, seatedAt, settlementOf } from "../chainView.js";
import { fetchRunLogs } from "../../auditFetch.js";
import { perform } from "../act.js";
import { ensureDrawerOpen } from "../drawer.js";
import { addTel, leaveTable, renewSessionKeyIfAsked, settleKeyDecision, sitDown, withdrawAll } from "../onboard.js";
import { sleep, waitUntil, type Player } from "../player.js";
import { decide } from "../policy.js";
import { snapshotOf } from "../snapshot.js";
import { bigBlindOf, startBlindsVote, startBotVoteByRightClick, waitForBar } from "../voteSteps.js";
import type { Ctx, TableInfo } from "./context.js";
import { cashOutProblems, netOfSeats, shown } from "./expect.js";
import { must } from "./lobbySteps.js";

const STEP_MS = 90_000;
const BOTS_SIT_MS = 30_000;
const NO_BOT_WATCH_MS = 20_000;
const BOTS_LEAVE_MS = 120_000;
// A turn nobody plays is checked where a check is legal, so a hand the newcomer lets pass can take four 45 s turns.
const HAND_END_MS = 240_000;
const HANDS_MS = 6 * 60_000;
/** Layout readings of a turn of the newcomer, at most this many at one table. */
const TURN_READINGS = 4;
const BOT_TAGS = '[data-testid^="seat-"][data-testid$="-bot"]';
const RESULT_SHOWN_MS = 5_000;
const STAYS_AWAY_MS = 5_000;
export const DELIBERATE_FAILURE = "failing on purpose after sitting (--fail-after-sit)";

/** The pictures of a bot table: at the newcomer's first turn, and of its first settled hand. */
export interface TableShots {
  turn: (ctx: Ctx) => Promise<void>;
  result?: (ctx: Ctx) => Promise<void>;
}

export async function shootResult(ctx: Ctx, name: string): Promise<void> {
  const { page } = ctx.newcomer;
  // The chain settles a moment before the page shows it.
  await page.getByTestId("result-panel").first().waitFor({ state: "attached", timeout: RESULT_SHOWN_MS }).catch(() => undefined);
  await ctx.shot(name, page);
}

export async function openTableAt(ctx: Ctx, table: TableInfo, p: Player = ctx.newcomer): Promise<void> {
  await p.page.goto(`${ctx.site}/table/${table.id}`);
  await waitUntil(`table ${table.id} to be up`, STEP_MS, async () => {
    const { state } = await snapshotOf(p.page);
    return state === "ready" || state === "needs-session-key" ? true : undefined;
  });
  await settleKeyDecision(p);
  if ((await snapshotOf(p.page)).state === "ready") await waitProven(p, table);
}

/** "ready" says the key is active on chain; the game channel proves it a moment later, and refuses a seat until then. */
export async function waitProven(p: Player, table: TableInfo): Promise<void> {
  const state = p.page.getByTestId("connection-state");
  await waitUntil(`table ${table.id}: the game channel to prove the session key`, STEP_MS, async () => ((await state.getAttribute("title"))?.includes("session key proven") ? true : undefined), 100);
}

async function leave(ctx: Ctx, table: TableInfo): Promise<void> {
  // Between two hands, so the seat is paid at once.
  await waitUntil(`table ${table.id}: the hand to end`, HAND_END_MS, async () => ((await openHandId(table.reader)) === 0n ? true : undefined), 200);
  await leaveTable(ctx.newcomer);
  await waitUntil(`table ${table.id}: the newcomer's seat to be free`, HAND_END_MS, async () => ((await seatedAt(table.reader, ctx.newcomer.address)).seated ? undefined : true));
}

/** Step 6: at a table without bots nobody joins and no hand starts; leaving returns the stack. */
export async function quietTable(ctx: Ctx, table: TableInfo, depositWei: bigint): Promise<void> {
  const p = ctx.newcomer;
  await openTableAt(ctx, table);
  await addTel(p, depositWei, table.reader);
  await renewSessionKeyIfAsked(p);
  const seat = await sitDown(p, table.minBuyIn, 0, table.reader);
  if (ctx.failAfterSit) throw new Error(DELIBERATE_FAILURE);
  const until = Date.now() + NO_BOT_WATCH_MS;
  while (Date.now() < until) {
    const snap = await snapshotOf(p.page);
    const others = snap.seats.filter((s) => s.occupied && s.n !== seat);
    if (others.length > 0 || (await p.page.locator(BOT_TAGS).count()) > 0) throw new Error(`table ${table.id}: somebody sat down (seats ${others.map((s) => s.n).join(",")})`);
    if ((await openHandId(table.reader)) !== 0n) throw new Error(`table ${table.id}: a hand started with one player`);
    await sleep(1_000);
  }
  await ctx.shot("08-table4-seated-alone", p.page);
  await leave(ctx, table);
  const lobby = await lobbyOf(table.reader, p.address);
  if (lobby !== depositWei) throw new Error(`after leaving, the lobby balance is ${lobby} wei, expected the deposit ${depositWei}`);
  ctx.ok(`6. table ${table.id} (no bots): deposited ${shown(depositWei)} chips, sat with ${shown(table.minBuyIn)}, no bot and no hand for 20 s, left and the stack is back in the lobby balance`);
}

export async function sitWithBots(ctx: Ctx, table: TableInfo): Promise<number> {
  const p = ctx.newcomer;
  const started = Date.now();
  const seat = await sitDown(p, table.minBuyIn, 0, table.reader);
  const left = Math.max(1, BOTS_SIT_MS - (Date.now() - started));
  await waitUntil(`table ${table.id}: ${table.houseBots} bot(s) to sit within 30 s`, left, async () => ((await p.page.locator(BOT_TAGS).count()) === table.houseBots ? true : undefined), 200);
  if ((await p.page.getByTestId(`seat-${seat}-bot`).count()) !== 0) throw new Error(`table ${table.id}: the newcomer's seat carries the BOT tag`);
  const tag = (await p.page.locator(BOT_TAGS).first().textContent())?.trim();
  if (tag !== "BOT") throw new Error(`table ${table.id}: the bot tag reads "${String(tag)}"`);
  ctx.print(`   table ${table.id}: ${table.houseBots} bot(s) seated ${((Date.now() - started) / 1000).toFixed(1)} s after the newcomer clicked Sit`);
  return seat;
}

/** Takes the newcomer's turns through the page until `wanted` hands it acted in have settled. */
async function playHands(ctx: Ctx, table: TableInfo, wanted: number, measure: boolean, shots: TableShots): Promise<string[]> {
  const p = ctx.newcomer;
  let turnShot = false;
  const acted = new Set<string>();
  const settled = new Set<string>();
  const latenciesMs: number[] = [];
  let readings = 0;
  const until = Date.now() + HANDS_MS;
  while (settled.size < wanted) {
    if (Date.now() > until) throw new Error(`table ${table.id}: ${settled.size} of ${wanted} hands settled with the newcomer acting in time`);
    for (const id of acted) {
      if (settled.has(id) || (await settlementOf(table.reader, BigInt(id))) === null) continue;
      settled.add(id);
      if (settled.size === 1) await shots.result?.(ctx);
      if (measure) await ctx.layout.table(`table ${table.id}, result of hand ${id}`);
    }
    if (settled.size >= wanted) break;
    const snap = await snapshotOf(p.page);
    const mine = snap.seats.find((s) => s.mine);
    if (mine === undefined && !(await seatedAt(table.reader, p.address)).seated) {
      await sitDown(p, table.minBuyIn, 0, table.reader);
      continue;
    }
    const hand = snap.hand !== null && snap.hand !== "none" ? snap.hand : null;
    const barUp = snap.bar.fold || snap.bar.check || snap.bar.call;
    if (!barUp || snap.bar.pending || hand === null || mine === undefined || (await handIsOver(table.reader, BigInt(hand)))) {
      await sleep(200);
      continue;
    }
    if (!turnShot) {
      turnShot = true;
      await shots.turn(ctx);
    }
    if (measure && readings < TURN_READINGS) {
      readings += 1;
      await ctx.layout.table(`table ${table.id}, the newcomer's turn in hand ${hand}`);
    }
    const decision = decide({
      plan: "calm", boardCount: snap.cards.filter((c) => c.area === "board").length,
      legal: { fold: snap.bar.fold, check: snap.bar.check, call: snap.bar.call, raise: snap.bar.raise },
      isShort: false, anyAllIn: snap.seats.some((s) => s.allIn), raisedOver: false, timeoutDone: true, isLeaver: false, roll: Math.random(),
    });
    const env = { reader: table.reader, bigBlind: table.bigBlind, handId: BigInt(hand), seat: mine.n, latenciesMs, rng: Math.random };
    if (await perform(p, decision, snap, env)) acted.add(hand);
  }
  return [...settled];
}

/**
 * Seconds until the bots left. Null on a live site when another player is seated: the bots stay for that player, so their leaving cannot
 * be seen in this run. A fork has no other player, so there the bots must leave.
 */
export async function botsGone(ctx: Ctx, table: TableInfo): Promise<number | null> {
  const started = Date.now();
  const { page } = ctx.newcomer;
  const outcome = await waitUntil(`table ${table.id}: the bots to leave`, BOTS_LEAVE_MS, async () => {
    const others = (await snapshotOf(page)).seats.filter((s) => s.occupied && !s.mine);
    if (others.length === 0) return (await openHandId(table.reader)) === 0n ? "gone" : undefined;
    // Read from the same snapshot as the seats, so a bot that leaves between two reads is not taken for a player.
    return ctx.mode === "real" && others.some((s) => !s.bot) ? "stay" : undefined;
  });
  return outcome === "gone" ? (Date.now() - started) / 1000 : null;
}

/**
 * The votes of a player who is the only person at the table, so each passes at once: the blinds double, and the bot it
 * right-clicked leaves and stays away. It sits down with a new stack first and then lets its turns pass, so that it cannot
 * lose its seat (and with it both votes) in the middle.
 */
async function vote(ctx: Ctx, table: TableInfo): Promise<void> {
  const p = ctx.newcomer;
  const { page } = p;
  if ((await seatedAt(table.reader, p.address)).seated) await leave(ctx, table);
  await sitDown(p, table.minBuyIn, 0, table.reader);
  const before = await bigBlindOf(table.reader);
  const bots = page.locator(BOT_TAGS);
  await waitUntil(`table ${table.id}: the bots to be there`, BOTS_SIT_MS, async () => ((await bots.count()) === table.houseBots ? true : undefined), 200);
  await startBlindsVote(page, async () => {
    await ctx.layout.table(`table ${table.id}, the Votes tab`);
    await ctx.shot("10-table2-votes-tab", page);
  });
  await waitForBar(page, /Vote passed\. The blinds go up/);
  await ctx.layout.table(`table ${table.id}, the result of a vote`);
  await ctx.shot("10a-table2-blinds-vote", page);
  const seat = await startBotVoteByRightClick(page, () => ctx.shot("10b-table2-bot-menu", page));
  await waitUntil(`table ${table.id}: the blinds to double`, HAND_END_MS, async () => ((await bigBlindOf(table.reader)) === before * 2n ? true : undefined), 200);
  await waitUntil(`table ${table.id}: the voted-out bot to be gone`, HAND_END_MS, async () => ((await bots.count()) === table.houseBots - 1 ? true : undefined), 200);
  await sleep(STAYS_AWAY_MS);
  if ((await bots.count()) !== table.houseBots - 1) throw new Error(`table ${table.id}: the voted-out bot came back`);
  ctx.ok(`   votes at table ${table.id}: the blinds doubled on chain, and the bot at seat ${seat} left after a right-click and stayed away`);
}

/** Steps 7 and 8: the bots join, hands settle with the newcomer acting, and the bots leave after it. */
export async function botTable(ctx: Ctx, table: TableInfo, hands: number, options: { number: number; measure: boolean; shots: TableShots; votes?: boolean }): Promise<void> {
  await openTableAt(ctx, table);
  await sitWithBots(ctx, table);
  const settled = await playHands(ctx, table, hands, options.measure, options.shots);
  const created = await bigBlindOf(table.reader);
  if (options.votes === true) await vote(ctx, table);
  await leave(ctx, table);
  const seconds = await botsGone(ctx, table);
  if (options.votes === true) await waitUntil(`table ${table.id}: the blinds to go back`, HAND_END_MS, async () => ((await bigBlindOf(table.reader)) === created ? true : undefined), 200);
  if (seconds === null) ctx.notChecked.push(`step ${options.number}: that the bots leave table ${table.id} (another player was seated)`);
  ctx.ok(`${options.number}. table ${table.id}: ${table.houseBots} bot(s) sat with the BOT tag, the newcomer's seat had none, hands ${settled.join(", ")} settled with the newcomer acting, it left, and ${seconds === null ? "another player was seated, so the bots stayed for that player: their leaving was not checked in this run" : `the bots left ${seconds.toFixed(0)} s later`}`);
}

async function shootCashier(ctx: Ctx, name: string): Promise<void> {
  const { page } = ctx.newcomer;
  // A drawer that does not open costs the picture, not the run.
  await ensureDrawerOpen(page).catch(() => undefined);
  await ctx.shot(name, page);
}

/** Step 9:the whole lobby balance back to the wallet, checked to the wei against receipts and events. */
export async function cashOut(ctx: Ctx, table: TableInfo): Promise<void> {
  const p = ctx.newcomer;
  await openTableAt(ctx, table);
  await shootCashier(ctx, "12-cashier-before-withdraw");
  const withdrawn = await withdrawAll(p, table.reader);
  await shootCashier(ctx, "13-cashier-after-withdraw");
  await p.wallet.settled();
  if (p.wallet.failures.length > 0) throw new Error(`wallet transactions failed: ${p.wallet.failures.join("; ")}`);
  let gasPaid = 0n;
  for (const { hash } of p.wallet.sent) {
    const receipt = await ctx.client.getTransactionReceipt({ hash });
    gasPaid += receipt.gasUsed * receipt.effectiveGasPrice;
  }
  const net = netOfSeats(await fetchRunLogs(ctx.client, table.reader.deployment), p.address);
  const walletWei = await ctx.client.getBalance({ address: p.address });
  must(cashOutProblems({
    claimWei: ctx.claimWei, gasPaid, net, lobbyWei: await lobbyOf(table.reader, p.address), walletWei,
    sent: p.wallet.sent.length, nonce: await ctx.client.getTransactionCount({ address: p.address }),
  }), "cash out");
  ctx.ok(`9. cash out: withdrew ${withdrawn} wei; PlayerVault holds 0 for the newcomer; wallet ${walletWei} wei = ${ctx.makeClaim ? "claim" : "funding"} ${ctx.claimWei} - gas ${gasPaid} + hands ${net} (${p.wallet.sent.length} wallet transactions)`);
}
