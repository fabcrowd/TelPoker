// Steps 1 to 10, the same for the fork run and for a running site.
import type { Address, Hex } from "viem";
import { PHONE_CONTEXT } from "../phone.js";
import { CLAIM_PAGES, claimSeatStep } from "./claimSteps.js";
import { openPage, type Ctx, type TableInfo } from "./context.js";
import { addNetwork, claim, listTables, noWallet, signIn, signInAddsNetwork } from "./lobbySteps.js";
import { straightToTable, type StraightProof } from "./straightSteps.js";
import { botTable, cashOut, quietTable, shootResult, type TableShots } from "./playSteps.js";

/** Hands that must settle with the newcomer acting at the table with several bots, and heads-up. */
const FULL_HANDS = 3;
const HEADS_UP_HANDS = 1;
/** The newcomer deposits this many buy-ins, but never more than 3/5 of the claim: the rest pays its gas. */
const DEPOSIT_BUY_INS = 8n;

export interface PickedTables {
  /** No bots, the smallest buy-in. */
  quiet: TableInfo;
  /** The table with the most bots. */
  bots: TableInfo;
  /** A two-seat table with a bot. */
  headsUp: TableInfo;
}

export function pickTables(tables: readonly TableInfo[]): PickedTables {
  const quiet = [...tables].filter((t) => t.houseBots === 0).sort((a, b) => (a.minBuyIn < b.minBuyIn ? -1 : a.minBuyIn > b.minBuyIn ? 1 : 0))[0];
  const headsUp = tables.find((t) => t.maxSeats === 2 && t.houseBots > 0);
  const bots = [...tables].filter((t) => t !== headsUp && t.houseBots > 0).sort((a, b) => b.houseBots - a.houseBots)[0];
  if (quiet === undefined || headsUp === undefined || bots === undefined) throw new Error("the run needs a table without bots, a two-seat table with a bot and another table with bots");
  return { quiet, bots, headsUp };
}

export function depositFor(picked: PickedTables, claimWei: bigint): bigint {
  const largest = [picked.quiet, picked.bots, picked.headsUp].reduce((max, t) => (t.minBuyIn > max ? t.minBuyIn : max), 0n);
  const wanted = largest * DEPOSIT_BUY_INS;
  const cap = (claimWei * 3n) / 5n;
  const deposit = wanted < cap ? wanted : cap;
  if (deposit < largest) throw new Error(`a claim of ${claimWei} wei is too small for a buy-in of ${largest} wei`);
  return deposit;
}

/** A desktop page and a phone page that watch the table with bots: they are measured with the newcomer's own page. */
async function openWatchers(ctx: Ctx, table: TableInfo): Promise<void> {
  const spectator = await openPage(ctx.browser, ctx.mode, { viewport: { width: 1280, height: 1100 } });
  const phone = await openPage(ctx.browser, ctx.mode, PHONE_CONTEXT, true);
  await Promise.all([spectator.goto(`${ctx.site}/table/${table.id}`), phone.goto(`${ctx.site}/table/${table.id}`)]);
  ctx.layout.tablePages = [{ name: "newcomer-1440x900", page: ctx.newcomer.page }, { name: "spectator-1280x1100", page: spectator }, { name: "phone-390x844", page: phone }];
}

const BOTS_SHOTS: TableShots = {
  turn: async (ctx) => {
    await ctx.shot("09-table2-bots-hand-desktop", ctx.newcomer.page);
    const phone = ctx.layout.tablePages.find((p) => p.name.startsWith("phone"));
    if (phone !== undefined) await ctx.shot("09-table2-bots-hand-phone", phone.page);
  },
  result: (ctx) => shootResult(ctx, "10-table2-hand-result"),
};
const HEADS_UP_SHOTS: TableShots = { turn: (ctx) => ctx.shot("11-table3-heads-up", ctx.newcomer.page) };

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
  // The dearest table: the claim has to be enough for it. Not on a running site, where a second claim would use up the network's cap.
  const dearest = ctx.tables.reduce((a, t) => (t.minBuyIn > a.minBuyIn ? t : a));
  const straight = ctx.mode === "fork" && !ctx.failAfterSit ? await straightToTable(ctx, dearest) : null;
  await quietTable(ctx, picked.quiet, depositFor(picked, ctx.claimWei));
  await openWatchers(ctx, picked.bots);
  await botTable(ctx, picked.bots, FULL_HANDS, { number: 7, measure: true, shots: BOTS_SHOTS, votes: ctx.mode === "fork" });
  await botTable(ctx, picked.headsUp, HEADS_UP_HANDS, { number: 8, measure: false, shots: HEADS_UP_SHOTS });
  // It needs the second wallet's lobby balance from step 5b.
  if (straight !== null) await claimSeatStep(ctx, picked.headsUp);
  await cashOut(ctx, picked.bots);
  for (const line of ctx.layout.report()) ctx.print(line);
  const needed = straight === null ? NEEDED : [...NEEDED, "table straight-phone-390x844", ...CLAIM_PAGES.map((name) => `table ${name}`), ...CLAIM_PAGES.map((name) => `lobby ${name}`)];
  const missed = needed.filter((name) => !ctx.layout.measured.has(name));
  if (missed.length > 0) throw new Error(`layout: never measured: ${missed.join(", ")}`);
  if (ctx.layout.problems.length > 0) throw new Error(`layout problems: ${ctx.layout.problems.length}`);
  ctx.ok("10. layout: lobby with the steps at 1440x900 and 390x844, table with chip figures and bot tags at 1440x900, 1280x1100 and 390x844 (touch): 0 problems");
  return claimed === null ? null : { faucet: claimed.faucet, claimHash: claimed.hash, straight };
}
