import { formatTel, Phase } from "@telcoinpoker/shared";
import { forkTestClient } from "../chain.js";
import { advanceChainTime, forkAdvanceSeconds, type RpcRequester } from "../chainTime.js";
import { SETTLE_TIMEOUT_SECONDS } from "../config.js";
import { together } from "../together.js";
import { handChainView, lobbyOf, openHandId, seatedAt, seatLeaving, stackAtOpen, timeoutState, type TimeoutState } from "./chainView.js";
import { stopChild, type Child } from "./children.js";
import { openDrawerTab } from "./drawer.js";
import { clickWhenEnabled, leaveTable, syncedBalances, withdrawAll } from "./onboard.js";
import type { Orchestrator } from "./orchestrator.js";
import { sleep, waitUntil, type Player } from "./player.js";
import { milestone, type RunEnv, type RunStats } from "./runTypes.js";
import { snapshotOf } from "./snapshot.js";

const KILL_WINDOW_MS = 120_000;
const POLL_MS = 20;
const STEP_MS = 90_000;
/** Seconds the fork's clock moves past the settle timeout before the force exit: slack for the leave request, and for each retry. */
const EXTRA_SECONDS = 5;
const FORCE_TRIES = 3;
/** The page's TURN_TIMEOUT_GRACE_S (web/src/lib/table/exits.ts; a test keeps the two equal): how long past a turn's deadline it waits. */
export const PAGE_TIMEOUT_GRACE_SECONDS = 45;
/**
 * The phase the hand is in when the server is killed. Betting is the one phase with no void, so every run has to use the page's
 * "Time out this turn" control; a run that did not is a violation (noTimeoutViolation). It is also the only phase that stays put: in the others, transactions the server sent before it died can still move the hand.
 */
const KILL_PHASE: number = Phase.Betting;

async function seatsLeft(env: RunEnv, players: readonly Player[]): Promise<boolean> {
  const states = await Promise.all(players.map((p) => seatedAt(env.reader, p.address)));
  return states.every((s) => !s.seated);
}

/** Withdraws every lobby balance through the cashier pages. */
export async function withdrawEveryone(env: RunEnv, stats: RunStats): Promise<void> {
  await together(env.players.map((p) => withdrawAll(p, env.reader)));
  await milestone(env, stats, "after-withdraw");
}

/** Real mode: everyone clicks Leave table between or during hands, the pages keep playing until all are paid, then everyone withdraws. */
export async function drainWithLeaveTable(env: RunEnv, stats: RunStats, orch: Orchestrator): Promise<void> {
  orch.resitter.enabled = false;
  await orch.resitter.settled();
  for (const p of env.players) if ((await seatedAt(env.reader, p.address)).seated) await leaveTable(p);
  await orch.run(async () => (await seatsLeft(env, env.players)) && (await orch.idle()));
  orch.stopWatching();
  await orch.finish();
  await withdrawEveryone(env, stats);
}

const phaseName = (phase: number): string => Object.entries(Phase).find(([, value]) => value === phase)?.[0] ?? "unknown";

/** Pure: where the hand and the page's exits stand, for the message of a wait that ran out. */
export function stallReport(handId: bigint, state: TimeoutState | null, exitsText: string | null): string {
  const exits = exitsText === null ? "the page shows no exits" : `the page's exits say: ${exitsText.split(/\s*\n\s*/).filter((l) => l !== "").join(" | ")}`;
  if (state === null) return `no hand is open; ${exits}`;
  const actor = state.actorSeat === null ? "nobody to act" : `seat ${state.actorSeat} to act${state.actorLeaving ? " (leaving)" : ""}`;
  return `hand ${handId} is in phase ${phaseName(state.phase)} (${state.phase}), ${actor}, last progress at ${state.lastProgress} (unix s); ${exits}`;
}

/** Pure: the violation of a run whose hand had left Betting before the page's "Time out this turn" was pressed; null when it was used. */
export function noTimeoutViolation(handId: bigint, ended: number, phase: number): string | null {
  if (ended > 0) return null;
  return `hand ${handId}: no turn was timed out from the page; after the server was killed the hand was found in phase ${phaseName(phase)} (${phase})`;
}

/** Reads what stallReport names. It runs only on a failure, so a read that fails too must not hide the first error. */
async function describeStall(env: RunEnv, p: Player | undefined): Promise<string> {
  try {
    const exits = p?.page.getByTestId("exits");
    const text = exits !== undefined && (await exits.count()) > 0 ? await exits.innerText({ timeout: 5_000 }) : null;
    const handId = await openHandId(env.reader);
    return stallReport(handId, handId === 0n ? null : await timeoutState(env.reader, handId), text);
  } catch (error) {
    return `the state could not be read (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`;
  }
}

/**
 * While the hand is in Betting, `p` ends one turn after the other with the page's "Time out this turn". Returns how many it ended.
 * With the server dead nothing deals and nobody bets, and a timeout only checks or folds, so each seat has at most one turn left.
 */
async function timeOutTheBetting(env: RunEnv, p: Player, handId: bigint, clock: RpcRequester): Promise<number> {
  const { reader } = env;
  for (let ended = 0; ; ended++) {
    const state = await timeoutState(reader, handId);
    if (state.phase !== Phase.Betting) return ended;
    if (ended >= env.players.length) throw new Error(`the hand is still in Betting after ${ended} timed-out turns`);
    const { nextSeq } = await handChainView(reader, handId);
    const now = Number((await reader.client.getBlock()).timestamp);
    await advanceChainTime(clock, forkAdvanceSeconds(state.lastProgress, state.actTimeout + PAGE_TIMEOUT_GRACE_SECONDS + EXTRA_SECONDS, now));
    await openDrawerTab(p.page, "help");
    if (ended === 0) await env.shots.take("exits-server-dead", [{ name: p.label, page: p.page }]);
    await clickWhenEnabled(p, "time-out-turn", "the Time out this turn button");
    await waitUntil(`the turn of seat ${state.actorSeat} to end`, STEP_MS, async () => {
      const view = await handChainView(reader, handId);
      return view.nextSeq > nextSeq || view.phase !== Phase.Betting ? true : undefined;
    });
    env.print(`hand ${handId}: ${p.label} timed out the turn of seat ${state.actorSeat} from its wallet, with the server dead`);
  }
}

/**
 * Fork only. The server is killed in the middle of a hand (KILL_PHASE); one player leaves from its wallet, times out the turns
 * that are left when the hand is in Betting, blocks are mined past the table's wait, and the same player force-exits. Returns
 * the voided hand's id. A failure names the hand's phase, the seat to act and what the page's exits say.
 */
export async function killAndForceExit(env: RunEnv, stats: RunStats, orch: Orchestrator, server: Child): Promise<bigint> {
  const watched: { player?: Player } = {};
  try {
    return await killThenExit(env, stats, orch, server, watched);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}; ${await describeStall(env, watched.player ?? env.players[0])}`, { cause: error });
  }
}

async function killThenExit(env: RunEnv, stats: RunStats, orch: Orchestrator, server: Child, watched: { player?: Player }): Promise<bigint> {
  const { reader } = env;
  orch.resitter.enabled = false;
  await orch.resitter.settled();
  const handId = await waitUntil(`a hand in phase ${phaseName(KILL_PHASE)}`, KILL_WINDOW_MS, async () => {
    const id = await openHandId(reader);
    if (id === 0n) return undefined;
    const phase = (await handChainView(reader, id)).phase;
    return phase === KILL_PHASE ? id : undefined;
  }, POLL_MS);
  stopChild(server);
  orch.stopWatching();
  stats.handsSeen.add(String(handId));
  env.print(`server killed while hand ${handId} was in phase ${phaseName(KILL_PHASE)}`);

  const seats = await Promise.all(env.players.map(async (p) => ({ p, ...(await seatedAt(reader, p.address)) })));
  const victim = seats.find((s) => s.seated);
  if (victim === undefined) throw new Error("nobody is seated at the killed hand");
  watched.player = victim.p;
  const lobbyBefore = await lobbyOf(reader, victim.p.address);

  await openDrawerTab(victim.p.page, "help");
  await clickWhenEnabled(victim.p, "leave-direct", "the direct leave button");
  await waitUntil(`${victim.p.label}'s leave request`, STEP_MS, async () => ((await seatLeaving(reader, victim.seat)) ? true : undefined));
  // The leave is in a block, and with it everything the server had sent before it died: from here only this scenario moves the hand.
  const owed = await stackAtOpen(reader, handId, victim.seat);
  const clock = forkTestClient() as unknown as RpcRequester;
  const ended = await timeOutTheBetting(env, victim.p, handId, clock);
  const { phase: stalledIn } = await handChainView(reader, handId);
  env.print(`hand ${handId} is stalled in phase ${phaseName(stalledIn)} after ${ended} turn(s) timed out from the page`);
  const unused = noTimeoutViolation(handId, ended, stalledIn);
  if (unused !== null) stats.violations.push(unused);
  await advanceChainTime(clock, SETTLE_TIMEOUT_SECONDS.fork + EXTRA_SECONDS);

  let freed = false;
  for (let attempt = 0; attempt < FORCE_TRIES && !freed; attempt++) {
    await openDrawerTab(victim.p.page, "help");
    await clickWhenEnabled(victim.p, "force-exit", "the force exit button");
    freed = await waitUntil(`${victim.p.label}'s force exit`, 20_000, async () => (!(await seatedAt(reader, victim.p.address)).seated ? true : undefined)).catch(() => false);
    if (!freed) await advanceChainTime(clock, EXTRA_SECONDS);
  }
  if (!freed) {
    const snap = await snapshotOf(victim.p.page);
    const phase = (await handChainView(reader, handId)).phase;
    throw new Error(`the force exit did not free the seat (hand ${handId} phase ${phase}); page: ${JSON.stringify(snap.txStatuses)} ${snap.actError ?? ""} ${snap.bodyText.slice(-400)}`);
  }
  const credited = (await lobbyOf(reader, victim.p.address)) - lobbyBefore;
  if (credited !== owed) stats.violations.push(`force exit credited ${credited} wei, the stack plus refunded commitment was ${owed}`);
  if ((await openHandId(reader)) !== 0n) stats.violations.push("the hand is still open after the force exit");
  await syncedBalances(victim.p, reader);
  env.print(`force exit by ${victim.p.label} credited ${formatTel(credited, 4)} TEL`);

  for (const s of seats) {
    if (s.p === victim.p || !s.seated) continue;
    await openDrawerTab(s.p.page, "help");
    await clickWhenEnabled(s.p, "leave-direct", "the direct leave button");
  }
  await waitUntil("every seat to be paid", STEP_MS, async () => ((await seatsLeft(env, env.players)) ? true : undefined));
  await sleep(500);
  await milestone(env, stats, "after-force-exit");
  await withdrawEveryone(env, stats);
  for (const p of env.players) await snapshotOf(p.page);
  return handId;
}
