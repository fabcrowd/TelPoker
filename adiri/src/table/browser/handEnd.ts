import { Phase } from "@telcoinpoker/shared";
import { handChainView, settlementOf, stackAt } from "./chainView.js";
import { handStackProblems } from "./feeRules.js";
import { ensureDrawerOpen, openDrawerTab } from "./drawer.js";
import { clickWhenEnabled, closeDrawerFor } from "./onboard.js";
import { isPhone } from "./phone.js";
import { waitUntil } from "./player.js";
import { potsProblems } from "./potsCheck.js";
import { milestone, type HandRec, type RunEnv, type RunStats } from "./runTypes.js";
import { snapshotOf, stackWeiOf } from "./snapshot.js";

const RESULT_WAIT_MS = 30_000;
const VERIFY_WAIT_MS = 60_000;
/** Deck checks wanted by the run: at least two must report ok. */
const VERIFY_TARGET = 3;

/** True when every page, the spectator's included, shows the result panel of the hand. */
async function resultsEverywhere(env: RunEnv, id: string): Promise<boolean> {
  // The receipt lives in the side drawer, which may be closed on a narrower window; every page, the spectator's too, opens it first.
  // Not on a phone: there the drawer covers the next hand's buttons, and the result is read from the page with it closed too.
  await Promise.all([...env.players.map((p) => p.page), env.spectator].filter((page) => !isPhone(page)).map((page) => ensureDrawerOpen(page)));
  const snaps = await Promise.all([...env.players.map((p) => p.page), env.spectator].map((page) => snapshotOf(page)));
  return snaps.every((s) => s.resultHand === id);
}

/** Pure: a voided hand has no result to show (and no hole cards when it stalled before the deal), so its page checks are skipped where the audit judges the void. */
export function pageChecksSkipped(phase: number, auditJudgesVoids: boolean): boolean {
  return auditJudgesVoids && phase === Phase.Voided;
}

/** The phase the hand ended in; the RPC may lag behind the pages, so it is polled. A hand not seen to end counts as not voided: its page checks run. */
async function endedPhase(env: RunEnv, handId: bigint): Promise<number> {
  return waitUntil(`hand ${handId}: its end on the chain`, RESULT_WAIT_MS, async () => {
    const { phase } = await handChainView(env.reader, handId);
    return phase === Phase.Settled || phase === Phase.Voided ? phase : undefined;
  }).catch(() => Phase.None);
}

/**
 * After a hand: every participant saw its own cards with a matching commitment, every page shows the result, and the
 * first few results are checked with the page's own "Verify deck" button against the chain.
 */
export async function finalizeHand(env: RunEnv, stats: RunStats, rec: HandRec): Promise<void> {
  const label = `hand ${rec.id}`;
  if (env.auditJudgesVoids === true && pageChecksSkipped(await endedPhase(env, BigInt(rec.id)), true)) {
    env.print(`${label} was voided: the pages have no result to check, the audit judges the void`);
    return;
  }
  const seatOf = await Promise.all(env.players.map(async (p) => (await snapshotOf(p.page)).seats.find((s) => s.mine)?.n ?? null));
  for (const [i, seat] of seatOf.entries()) {
    const was = rec.participants?.includes(seat ?? -1) === true || (rec.participants === null && rec.holes.has(i));
    if (was && !rec.holes.has(i)) stats.violations.push(`${label}: ${env.players[i]?.label} never showed its own hole cards with a matching commitment`);
  }
  const shown = await waitUntil(`${label}: result panels`, RESULT_WAIT_MS, async () => ((await resultsEverywhere(env, rec.id)) ? true : undefined)).catch(() => false);
  if (!shown) {
    const now = await Promise.all([...env.players.map((p) => p.page), env.spectator].map((page) => snapshotOf(page)));
    stats.violations.push(`${label}: the result panel did not appear on every page (shown: ${now.map((n) => `${n.resultHand ?? "none"}/${n.hand ?? "none"}/${n.state}`).join(", ")})`);
    return;
  }
  stats.resultsSeen.add(rec.id);
  await receiptChecks(env, stats, rec, label);
  await stackChecks(env, stats, label);
  await milestone(env, stats, "result");
  if (stats.deckChecksOk + stats.deckChecksBad < VERIFY_TARGET) await verifyDeck(env, stats, rec);
  // The receipt and Verify deck are read; the film follows player0, whose page goes back to what a seated player sees by default.
  const first = env.players[0];
  if (first !== undefined) await closeDrawerFor(first);
}

const STACK_SETTLE_MS = 15_000;

/**
 * After settle every seated page shows each seat's stack equal to the chain's, which is net of the fee. The chain may start
 * the next hand (and debit its fee) between the two reads, so a mismatch counts only when it persists for the whole wait.
 */
async function stackChecks(env: RunEnv, stats: RunStats, label: string): Promise<void> {
  const problemsNow = async (): Promise<string[]> => {
    const out: string[] = [];
    for (const p of env.players) {
      const seats = (await snapshotOf(p.page)).seats.filter((s) => s.occupied).map((s) => ({ n: s.n, stack: stackWeiOf(s) }));
      const chain = new Map<number, bigint>();
      for (const s of seats) chain.set(s.n, await stackAt(env.reader, s.n));
      out.push(...handStackProblems(`${label} ${p.label}`, seats, chain));
    }
    return out;
  };
  let last = await problemsNow();
  const until = Date.now() + STACK_SETTLE_MS;
  while (last.length > 0 && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    last = await problemsNow();
  }
  for (const problem of last) if (!stats.violations.includes(problem)) stats.violations.push(problem);
}

/** The result each player's page received for the hand is consistent with its own pots and with the chain's HandSettled. */
async function receiptChecks(env: RunEnv, stats: RunStats, rec: HandRec, label: string): Promise<void> {
  const chain = await settlementOf(env.reader, BigInt(rec.id)).catch(() => null);
  for (const p of env.players) {
    const result = p.results?.find((r) => r.handId === rec.id);
    if (result === undefined) continue;
    for (const problem of potsProblems(`${label} ${p.label}`, result, chain)) if (!stats.violations.includes(problem)) stats.violations.push(problem);
  }
}

async function verifyDeck(env: RunEnv, stats: RunStats, rec: HandRec): Promise<void> {
  // The next hand is played meanwhile, and on a phone the receipt covers its buttons: the desktop players check the deck.
  const checkers = env.players.filter((x) => !isPhone(x.page));
  const p = checkers[(stats.deckChecksOk + stats.deckChecksBad) % checkers.length];
  if (p === undefined) return;
  await openDrawerTab(p.page, "receipt");
  await clickWhenEnabled(p, "verify-deck", "the Verify deck button");
  const ok = await waitUntil(`hand ${rec.id}: the deck verdict on ${p.label}`, VERIFY_WAIT_MS, async () => (await snapshotOf(p.page)).verifyOk ?? undefined).catch(() => "none");
  if (ok === "true") stats.deckChecksOk += 1;
  else {
    stats.deckChecksBad += 1;
    stats.violations.push(`hand ${rec.id}: Verify deck on ${p.label} answered ${ok}`);
  }
}
