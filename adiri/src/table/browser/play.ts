import { coverageNow } from "./coverage.js";
import { killAndForceExit, drainWithLeaveTable } from "./scenarios.js";
import type { Child } from "./children.js";
import type { Mode } from "../../mode.js";
import { Orchestrator } from "./orchestrator.js";
import { milestone, type RunEnv, type RunStats } from "./runTypes.js";
import { sleep } from "./player.js";

/** Hands the run plays at least, and the most it may play before it gives up on coverage. */
export const MIN_HANDS = 10;
export const MAX_HANDS = 30;
const COVERAGE_EVERY_MS = 3_000;

/**
 * Plays hands through the pages until enough settled and the audit's coverage rule holds, then ends the session:
 * the fork run kills the server and exits by force; the real run clicks Leave table. Returns the voided hand ids.
 */
export async function playAndEnd(mode: Mode, env: RunEnv, stats: RunStats, server: Child): Promise<{ orch: Orchestrator; voided: bigint[] }> {
  const orch = new Orchestrator(env, stats);
  let lastCheck = 0;
  await orch.run(async () => {
    if (stats.handsSeen.size < MIN_HANDS || Date.now() - lastCheck < COVERAGE_EVERY_MS || !(await orch.idle())) return false;
    lastCheck = Date.now();
    const state = await coverageNow(env.reader);
    if (state.missing.length > 0) env.print(`coverage still missing: ${state.missing.join("; ")}`);
    return state.missing.length === 0;
  }, MAX_HANDS);
  await orch.finish();
  await milestone(env, stats, "before-ending");
  if (mode === "real") {
    await drainWithLeaveTable(env, stats, orch);
    return { orch, voided: [] };
  }
  const voided = await killAndForceExit(env, stats, orch, server);
  await sleep(300);
  return { orch, voided: [voided] };
}
