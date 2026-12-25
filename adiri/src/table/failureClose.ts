import type { Mode } from "../mode.js";

// The closing decisions of an open-table run that did not end cleanly. Pure: they read nothing and send nothing.

/** The order of the failure path. Seats first, while the relayer still has gas; then lobby balances; the sweep-back last. */
export const FAILURE_ORDER = ["free-seats", "withdraw-lobbies", "sweep-back"] as const;

export interface SweepDecision {
  /** False while any seat is occupied (or could not be read): the relayer is the only key that can free an outside seat. */
  sweepRelayer: boolean;
  /** Run-key names the sweep-back leaves alone. */
  skip: string[];
  /** The exact command that finishes the job; null when nothing is left at the table. */
  rescueCommand: string | null;
  reason: string | null;
}

/** The command of the rescue tool for a run. */
export function rescueCommandFor(runId: string, mode: Mode): string {
  return `npm run adiri:table:rescue -- ${runId} ${mode}`;
}

/**
 * Pure: why a run that otherwise passed must fail at its close. `seats` are the occupied seat numbers after the close, or null
 * when the seat list could not be read. Null when every seat is empty.
 */
export function closeFailure(seats: readonly number[] | null): string | null {
  if (seats === null) return "seats could not be read at close";
  if (seats.length === 0) return null;
  return seats.map((n) => `seat ${n} still occupied at close`).join("; ");
}

/** What the contracts still hold for the run apart from seats, in wei: each is something the rescue tool gets out. */
export interface Leftover {
  unsweptRake: bigint;
  unclaimedFees: bigint;
  /** The run keys' lobby balances together. */
  lobby: bigint;
}

const NOTHING_LEFT: Leftover = { unsweptRake: 0n, unclaimedFees: 0n, lobby: 0n };

/**
 * Pure: `seatsLeft` is the number of occupied seats after the closing attempt, or null when the chain could not be read.
 * `leftover` is null when the balances could not be read.
 */
export function sweepDecision(seatsLeft: number | null, runId: string, mode: Mode, leftover: Leftover | null = NOTHING_LEFT): SweepDecision {
  if (seatsLeft === 0) {
    const empty = leftover !== null && leftover.unsweptRake === 0n && leftover.unclaimedFees === 0n && leftover.lobby === 0n;
    return { sweepRelayer: true, skip: [], rescueCommand: empty ? null : rescueCommandFor(runId, mode), reason: null };
  }
  const what = seatsLeft === null ? "the seats could not be read" : `${seatsLeft} seat(s) are still occupied`;
  return {
    sweepRelayer: false,
    skip: ["relayer"],
    rescueCommand: rescueCommandFor(runId, mode),
    reason: `${what}: the relayer keeps its gas so that it can still free them, and is not swept back`,
  };
}
