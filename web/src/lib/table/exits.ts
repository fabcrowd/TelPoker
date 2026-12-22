import { Phase } from "@telcoinpoker/shared";
import { toFunctionSelector } from "viem";

/**
 * The contract's timeouts count seconds of chain time from the hand's `lastProgress`. Adiri makes a block only when a transaction waits,
 * so the latest block can show an old timestamp: the page counts on from it (`chainNowSec`) and waits this margin longer. It never uses
 * the computer's date and time.
 */
export const CLOCK_MARGIN_S = 3;

export const TOO_EARLY_MESSAGE = "The chain says it is a few seconds too early. Try again.";
export const TURN_OVER_MESSAGE = "That turn is already over. Nothing was sent.";

export interface ExitFacts {
  /** The open hand's chain phase (HandLedger), or null when unknown. */
  phase: number | null;
  /** The hand's `lastProgress`, unix seconds, or null when unknown. */
  lastProgress: number | null;
  seedTimeout: number | null;
  settleTimeout: number | null;
  /** The chain's time, unix seconds (`chainNowSec`), or null when unknown. */
  nowSec: number | null;
}

export type ExitStatus =
  | { state: "due" }
  | { state: "wait"; seconds: number }
  /** The contract refuses the call in this phase (a void: no open hand, or players are betting; a turn timeout: nobody is betting). */
  | { state: "none" }
  /** The facts could not be read: the button stays usable and the chain decides. */
  | { state: "unknown" };

/** Void and force exit follow `voidHand`: the seed timeout in Opened, the settle timeout in Blinds, AwaitDeal and AwaitSettle, never in Betting. */
export function exitStatus(f: ExitFacts): ExitStatus {
  if (f.phase === null || f.lastProgress === null) return { state: "unknown" };
  let timeout: number | null;
  if (f.phase === Phase.Opened) timeout = f.seedTimeout;
  else if (f.phase === Phase.Blinds || f.phase === Phase.AwaitDeal || f.phase === Phase.AwaitSettle) timeout = f.settleTimeout;
  else return { state: "none" };
  if (timeout === null || f.nowSec === null) return { state: "unknown" };
  const remaining = Math.ceil(f.lastProgress + timeout + CLOCK_MARGIN_S - f.nowSec);
  return remaining <= 0 ? { state: "due" } : { state: "wait", seconds: remaining };
}

/** How often the page reads the chain's facts while they can change the screen. */
export const EXIT_POLL_S = 4;
/** The server times a turn out this long after the deadline (TIMEOUT_SAFETY_MARGIN_MS, server/src/table/timeGate.ts). */
const SERVER_MARGIN_S = 3;
/** It adds the longest receipt delay of the last minutes, up to this much (SKEW_CAP_MS, same file). */
const SERVER_SKEW_CAP_S = 30;
/** It waits this much longer while it checks an action that came in at the last moment (ACTION_HOLD_MS, server/src/table/handPlay.ts). */
const SERVER_ACTION_HOLD_S = 5;

/**
 * How long past the contract's own deadline the page waits before it offers to time out a turn: until after a working server has sent
 * that timeout itself, in the longest wait it allows itself, plus one page reading and the clock margin. It does not cover a server
 * that sends in time but whose transaction is mined late, that the chain keeps answering TooEarly (it tries again every 2 s, up to 5
 * times), or that is restarting: a press can then race it. The one mined second is refused, because the next turn has its own
 * deadline, unless the next seat to act is leaving: that seat has no deadline and is timed out as well.
 */
export const TURN_TIMEOUT_GRACE_S = CLOCK_MARGIN_S + SERVER_MARGIN_S + SERVER_SKEW_CAP_S + SERVER_ACTION_HOLD_S + EXIT_POLL_S;

/**
 * The chain's time as far as the page can prove it: a timestamp the chain showed, plus the time since the page read it, counted by the
 * browser's steady clock. Never ahead of the chain's real time and independent of the computer's date and time, which may be wrong.
 * The offset is that timestamp less the steady clock, in ms; the highest one seen is the closest.
 */
export const chainOffsetMs = (chainSec: number): number => chainSec * 1000 - Math.ceil(performance.now());
export const chainNowSec = (offsetMs: number): number => Math.floor((Math.floor(performance.now()) + offsetMs) / 1000);

export interface TurnTimeoutFacts extends Pick<ExitFacts, "phase" | "lastProgress" | "nowSec"> {
  /** The contract's `actTimeout` in seconds, or null when unknown. */
  actTimeout: number | null;
  /** Whether the seat to act has asked to leave (the contract then needs no wait), or null when unknown. */
  actorLeaving: boolean | null;
}

/** Follows `HandLedger.timeout`: only in Betting, `actTimeout` after the last progress or at once for a leaving seat, plus the grace. */
export function turnTimeoutStatus(f: TurnTimeoutFacts): ExitStatus {
  if (f.phase === null || f.lastProgress === null) return { state: "unknown" };
  if (f.phase !== Phase.Betting) return { state: "none" };
  const clock = f.actorLeaving === true ? 0 : f.actTimeout;
  if (clock === null || f.nowSec === null) return { state: "unknown" };
  const remaining = Math.ceil(f.lastProgress + clock + TURN_TIMEOUT_GRACE_S - f.nowSec);
  return remaining <= 0 ? { state: "due" } : { state: "wait", seconds: remaining };
}

export function exitLabel(status: ExitStatus): string | null {
  return status.state === "wait" ? `Available in ${status.seconds}s` : null;
}

const TOO_EARLY_SELECTOR = toFunctionSelector("TooEarly()");
const NOT_VOIDABLE_SELECTOR = toFunctionSelector("NotVoidable()");

const BAD_PHASE_SELECTOR = toFunctionSelector("BadPhase()");

function errorText(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : typeof cause === "object" && cause !== null ? String((cause as { message?: unknown }).message ?? "") : "";
  const data = typeof cause === "object" && cause !== null ? String((cause as { data?: unknown }).data ?? "") : "";
  return `${message} ${data}`;
}

/** True when a wallet error is the contract refusing a call as too early (by name or by the error's selector in its data). */
export function isTooEarlyRevert(cause: unknown): boolean {
  const text = errorText(cause);
  return /TooEarly/i.test(text) || text.includes(TOO_EARLY_SELECTOR) || text.includes(NOT_VOIDABLE_SELECTOR);
}

/** True when a wallet error is the contract's BadPhase. Of the calls a wallet sends for this page only `timeout` can give it: nobody is betting any more. */
export function isBadPhaseRevert(cause: unknown): boolean {
  const text = errorText(cause);
  return /BadPhase/i.test(text) || text.includes(BAD_PHASE_SELECTOR);
}
