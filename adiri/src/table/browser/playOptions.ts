import { join } from "node:path";
import type { Address } from "viem";
import type { Mode } from "../../mode.js";
import { RESULTS_ROOT } from "../../results.js";
import { loadEarlierVault } from "../deployFile.js";
import { runDatabaseDir } from "../keys.js";

// Open-table mode: two bots hold a real table open until it is stopped, and any wallet can sit and play.

export const PLAY_BOTS = 2;
export const DEFAULT_MINUTES = 60;
export const DEFAULT_GRACE_MINUTES = 10;
/** The test wallet may be short when the run starts; the run waits for it this long. */
export const WAIT_FOR_FUNDS_MS = 60 * 60_000;
/** After the grace period an open hand is given this long to end before the seats are removed. */
export const HAND_END_WAIT_MS = 5 * 60_000;
/** Hands the fork guest plays before it leaves. */
export const GUEST_HANDS = 4;
export const GUEST_NAME = "tel_guest";
export const GUEST_COUNTRY = "CA";

export type GuestMode = "none" | "leaves" | "stays";

export interface PlayOptions {
  mode: Mode;
  headed: boolean;
  minutes: number;
  graceMinutes: number;
  guest: GuestMode;
  /** Reopen the table of this earlier run on its deployment instead of deploying a new one. */
  resume: string | undefined;
  /** `--earlier <runId>`: the PlayerVault of an earlier run, shown on the page so its owners can still withdraw (public record only). */
  earlier: { runId: string; vault: Address } | undefined;
  /** `--earlier-seat` (fork only): deploys earlier contracts, seats a wallet there and proves the page's way out (earlierSeat.ts). */
  earlierSeat?: boolean;
  /** `--film`: save frames of player0's and the spectator's pages for a person to review (see film.ts). */
  film: boolean;
}

function numberAfter(args: readonly string[], flag: string, fallback: number): number {
  const at = args.indexOf(flag);
  if (at < 0) return fallback;
  const value = Number(args[at + 1]);
  if (!Number.isFinite(value) || value < 0) throw new Error(`${flag} needs a number of minutes, 0 or more`);
  return value;
}

const RUN_ID = /^[0-9A-Za-z-]+$/;

function resumeId(args: readonly string[]): string | undefined {
  const at = args.indexOf("--resume");
  if (at < 0) return undefined;
  const id = args[at + 1];
  if (id === undefined || !RUN_ID.test(id)) throw new Error("--resume needs the id of an earlier run, as printed at its start");
  return id;
}

function earlierOf(args: readonly string[], vaultOf: (runId: string) => Address): { runId: string; vault: Address } | undefined {
  const at = args.indexOf("--earlier");
  if (at < 0) return undefined;
  const runId = args[at + 1];
  if (runId === undefined || !RUN_ID.test(runId)) throw new Error("--earlier needs the id of an earlier run, as printed at its start");
  return { runId, vault: vaultOf(runId) };
}

/** The command line of `table-play`. `--guest` and `--guest-stays` are for the fork only. `--earlier` reads the earlier run's public deployment record (`vaultOf`), never its keys. */
export function parsePlayArgs(args: readonly string[], vaultOf: (runId: string) => Address = loadEarlierVault): PlayOptions {
  const mode: Mode = args.includes("real") ? "real" : "fork";
  const stays = args.includes("--guest-stays");
  const leaves = args.includes("--guest");
  if ((stays || leaves) && mode === "real") throw new Error("--guest and --guest-stays use a wallet funded by anvil_setBalance: fork only");
  if (stays && leaves) throw new Error("use --guest or --guest-stays, not both");
  const earlierSeat = args.includes("--earlier-seat");
  if (earlierSeat && mode === "real") throw new Error("--earlier-seat proves the page's way out of a seat at an earlier deployment with wallets funded by anvil_setBalance: fork only");
  if (earlierSeat && args.includes("--earlier")) throw new Error("use --earlier or --earlier-seat, not both");
  const guest: GuestMode = stays ? "stays" : leaves ? "leaves" : "none";
  const minutes = numberAfter(args, "--minutes", DEFAULT_MINUTES);
  const graceMinutes = stays ? 0 : numberAfter(args, "--grace", DEFAULT_GRACE_MINUTES);
  return { mode, headed: args.includes("--headed"), minutes, graceMinutes, guest, resume: resumeId(args), earlier: earlierOf(args, vaultOf), ...(earlierSeat ? { earlierSeat } : {}), film: args.includes("--film") };
}

export const playStopFile = (mode: Mode): string => join(RESULTS_ROOT, mode, "play.stop");

export type StopReason = "stop-file" | "time" | "signal";

/** Pure: why the table should close now, or null. */
export function stopReason(state: { stopFileExists: boolean; elapsedMs: number; minutes: number; signalled: boolean }): StopReason | null {
  if (state.signalled) return "signal";
  if (state.stopFileExists) return "stop-file";
  if (state.elapsedMs >= state.minutes * 60_000) return "time";
  return null;
}

export interface OutsideSeat {
  seat: number;
  owner: Address;
  stack: bigint;
  lobby: bigint;
  leaving: boolean;
}

/** Pure: the one reminder line per minute of the grace period. */
export function reminderLine(s: OutsideSeat, minutesLeft: number, fmt: (wei: bigint) => string): string {
  return `Grace: ${s.owner} still holds seat ${s.seat} with stack ${fmt(s.stack)} TEL and lobby balance ${fmt(s.lobby)} TEL; click Leave table and Withdraw within ${minutesLeft} min (after that the seat is removed and the stack goes to the lobby balance, which only ${s.owner} can withdraw).`;
}

/** Pure: the line to print when a stop file from an earlier session was found and deleted at start; null when there was none. */
export function stopFileNotice(existed: boolean, path: string): string | null {
  return existed ? `Deleted the stop file left from an earlier session (${path}); it would have closed this table at once.` : null;
}

/** The open table's server database URL: one directory per run, outside the repo, reused by `--resume`. */
export function playDatabaseUrl(runId: string, keyDir?: string): string {
  return `pglite:${runDatabaseDir(runId, keyDir)}`;
}

/** Pure: the stem of the results file. A resumed session gets its own, so earlier results are not overwritten. */
export function resultStem(opts: Pick<PlayOptions, "resume">, sessionId: string): string {
  return opts.resume === undefined ? "play" : `play.resume.${sessionId}`;
}
