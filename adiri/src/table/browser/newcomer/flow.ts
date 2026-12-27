// Steps 1 to 10, the same for the fork run and for a running site.
import type { Address, Hex } from "viem";
import { PHONE_CONTEXT } from "../phone.js";
import { CLAIM_PAGES, claimSeatStep } from "./claimSteps.js";
import { openPage, type Ctx, type TableInfo } from "./context.js";
import { addNetwork, claim, listTables, noWallet, signIn, signInAddsNetwork } from "./lobbySteps.js";
import { straightToTable, type StraightProof } from "./straightSteps.js";
import { botTable, cashOut, quietTable, shootResult, type TableShots } from "./playSteps.js";

/** Hands that must settle with the newcomer acting at the first bot table, and heads-up after the votes there. */
const FULL_HANDS = 3;
const HEADS_UP_HANDS = 1;
/** The newcomer deposits this many buy-ins, but never more than 3/5 of the claim: the rest pays its gas. */
const DEPOSIT_BUY_INS = 8n;

export interface PickedTables {
  /** No bots, the smallest buy-in. */
  quiet: TableInfo;
  /** The bot table with the smallest buy-in, the first of them by id. */
  bots: TableInfo;
  /** The next bot table that keeps one seat for a person: votes fill it. Null when a running site has none. */
  filled: TableInfo | null;
  /** No bots, the dearest buy-in: the second newcomer goes straight to it. */
  straight: TableInfo;
}

const byBuyIn = (a: TableInfo, b: TableInfo): number => (a.minBuyIn < b.minBuyIn ? -1 : a.minBuyIn > b.minBuyIn ? 1 : a.id - b.id);

export function pickTables(tables: readonly TableInfo[]): PickedTables {
  const without = tables.filter((t) => t.houseBots === 0).sort(byBuyIn);
  const withBots = tables.filter((t) => t.houseBots > 0).sort(byBuyIn);
  const [quiet, straight, bots] = [without[0], without[without.length - 1], withBots[0]];
  if (quiet === undefined || straight === undefined || bots === undefined) throw new Error("the run needs a table without bots and a table with bots");
  const filled = withBots.find((t) => t !== bots && t.houseBots === t.maxSeats - 1) ?? null;
  return { quiet, bots, filled, straight };
}

export function depositFor(picked: PickedTables, claimWei: bigint): bigint {
  const played = [picked.quiet, picked.bots, ...(picked.filled === null ? [] : [picked.filled])];
  const largest = played.reduce((max, t) => (t.minBuyIn > max ? t.minBuyIn : max), 0n);
  const wanted = largest * DEPOSIT_BUY_INS;
  const cap = (claimWei * 3n) / 5n;
  const deposit = wanted < cap ? wanted : cap;
  if (deposit < largest) throw new Error(`a claim of ${claimWei} wei is too small for a buy-in of ${largest} wei`);
  return deposit;
}

/** A desktop page and a phone page that watch the first table with bots: they are measured with the newcomer's own page. */
async function openWatchers(ctx: Ctx, table: TableInfo): Promise<void> {
  const spectator = await openPage(ctx.browser, ctx.mode, { viewport: { width: 1280, height: 1100 } });
  const phone = await openPage(ctx.browser, ctx.mode, PHONE_CONTEXT, true);
  await Promise.all([spectator.goto(`${ctx.site}/table/${table.id}`), phone.goto(`${ctx.site}/table/${table.id}`)]);
  ctx.layout.tablePages = [{ name: "newcomer-1440x900", page: ctx.newcomer.page }, { name: "spectator-1280x1100", page: spectator }, { name: "phone-390x844", page: phone }];
}

const BOTS_SHOTS: TableShots = {
  turn: async (ctx) => {
    await ctx.shot("09-bots-hand-desktop", ctx.newcomer.page);
    const phone = ctx.layout.tablePages.find((p) => p.name.startsWith("phone"));
    if (phone !== undefined) await ctx.shot("09-bots-hand-phone", phone.page);
  },
  result: (ctx) => shootResult(ctx, "10-hand-result"),
};
const HEADS_UP_SHOTS: TableShots = { turn: (ctx) => ctx.shot("11-heads-up", ctx.newcomer.page) };

const NEEDED = ["lobby desktop", "lobby phone", "table newcomer-1440x900", "table spectator-1280x1100", "table phone-390x844"];

/** Null when a running site made no claim or refused it for the day's cap: there is no claim transaction to audit. */
export async function runSteps(ctx: Ctx): Promise<{ faucet: Address; claimHash: Hex; straight: StraightProof | null } | null> {
  const picked = pickTables(ctx.tables);
  await noWallet(ctx);
  await addNetwork(ctx);
  await signInAddsNetwork(ctx);
  await signIn(ctx);
  const claimed = await claim(ctx);
  await listTables(ctx);
  // The dearest players-only table: the claim has to be enough for it, and no bot starts a hand the second newcomer would
  // have to sit through. Not on a running site, where a second claim would use up the network's cap.
  const straight = ctx.mode === "fork" && !ctx.failAfterSit ? await straightToTable(ctx, picked.straight, claimed?.direct !== undefined) : null;
  // After a direct claim the chips are in the lobby balance already: nothing is deposited.
  await quietTable(ctx, picked.quiet, claimed?.direct?.lobbyWei ?? depositFor(picked, ctx.claimWei), claimed?.direct !== undefined);
  await openWatchers(ctx, picked.bots);
  const votes = ctx.makeVotes ? { votes: { hands: HEADS_UP_HANDS, shots: HEADS_UP_SHOTS } } : {};
  await botTable(ctx, picked.bots, FULL_HANDS, { number: 7, measure: true, shots: BOTS_SHOTS, ...votes });
  // It needs the second wallet's lobby balance from step 5b.
  if (straight !== null) {
    if (picked.filled === null) throw new Error("the run needs a second bot table for the votes to fill");
    await claimSeatStep(ctx, picked.filled);
  }
  await cashOut(ctx, picked.bots);
  for (const line of ctx.layout.report()) ctx.print(line);
  const needed = straight === null ? NEEDED : [...NEEDED, "table straight-phone-390x844", ...CLAIM_PAGES.map((name) => `table ${name}`), ...CLAIM_PAGES.map((name) => `lobby ${name}`)];
  const missed = needed.filter((name) => !ctx.layout.measured.has(name));
  if (missed.length > 0) throw new Error(`layout: never measured: ${missed.join(", ")}`);
  if (ctx.layout.problems.length > 0) throw new Error(`layout problems: ${ctx.layout.problems.length}`);
  ctx.ok("10. layout: lobby with the steps at 1440x900 and 390x844, table with chip figures and bot tags at 1440x900, 1280x1100 and 390x844 (touch): 0 problems");
  return claimed === null ? null : { faucet: claimed.faucet, claimHash: claimed.hash, straight };
}
