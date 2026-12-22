// Time-gated contract calls. The contract's timeouts count seconds of block.timestamp. Adiri makes a block only when a
// transaction waits, so the chain's clock never moves by itself: the server watches its own clock and sends the
// call (which makes the block) once the deadline has passed.
import { TOO_EARLY_MAX_RETRIES, TooEarlyError, type LoopOptions, type OnChainTableConfig } from "./types";

/** A table whose act timeout is shorter than this leaves players too little time to answer. */
export const MIN_ACT_TIMEOUT_SECONDS = 15;
/** The seed timeout must leave this much room after the server's own wait for seeds. */
export const SEED_TIMEOUT_ROOM_SECONDS = 10;

/** Server time in milliseconds from which a call gated by `lastProgress + timeoutSeconds` may be sent. */
export function dueAtMs(lastProgressSeconds: number, timeoutSeconds: number, marginMs: number): number {
  return (lastProgressSeconds + timeoutSeconds) * 1000 + marginMs;
}

/** The call was dropped because the hand moved on (another player acted, the hand ended) before it could be sent. */
export class SupersededError extends Error {
  constructor() {
    super("the hand moved on before the time-gated call was sent");
    this.name = "SupersededError";
  }
}

/**
 * Sends a time-gated call. A too-early revert (the chain's clock is behind the server's) is not a failure: wait and
 * send again, a bounded number of times. After that the error is an ordinary one, so the table halts as for any failed call.
 *
 * `stillDue` re-reads the hand: after every too-early revert, and again before every retry, a false answer means the
 * call no longer fits the hand (its seat acted, the hand ended). It is dropped with SupersededError, not retried.
 * That matters because a refusal is ambiguous: the contract's voidHand answers NotVoidable both before its deadline and
 * for a hand that is already over, and the retries alone only bound the damage.
 */
export async function sendTimeGated<T>(
  send: () => Promise<T>,
  options: Pick<LoopOptions, "tooEarlyRetryMs">,
  sleep: (ms: number) => Promise<void>,
  stillDue?: () => Promise<boolean>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof TooEarlyError)) throw error;
      if (stillDue !== undefined && !(await stillDue())) throw new SupersededError();
      if (attempt >= TOO_EARLY_MAX_RETRIES) throw new Error(`${error.message}; still refused after ${attempt + 1} tries`);
      await sleep(options.tooEarlyRetryMs);
      if (stillDue !== undefined && !(await stillDue())) throw new SupersededError();
    }
  }
}

/** Samples older than this are forgotten. */
export const SKEW_WINDOW_MS = 5 * 60_000;
/** The most the server's lead over the chain's clock adds to a due time. */
export const SKEW_CAP_MS = 30_000;

/**
 * How far the server's clock runs ahead of the chain's. Every mined transaction of the table gives a sample: the server's
 * clock when the receipt came in, minus the block's timestamp. A block of our own transaction is only moments old, so the
 * difference is the skew plus the receipt's latency (which errs on the safe side). The largest value in the window is
 * added to every due time. Above the cap the value is clamped and a warning goes out once; this never fails startup.
 */
export class ClockSkew {
  #samples: { at: number; ahead: number }[] = [];
  #warned = false;
  readonly #warn: (message: string) => void;

  constructor(warn: (message: string) => void = () => undefined) {
    this.#warn = warn;
  }

  observe(blockTimestampSeconds: number, receivedAtMs: number): void {
    const ahead = receivedAtMs - blockTimestampSeconds * 1000;
    if (ahead > SKEW_CAP_MS && !this.#warned) {
      this.#warned = true;
      this.#warn(`the server's clock is ${Math.round(ahead / 1000)} s ahead of the chain's; timeouts wait ${SKEW_CAP_MS / 1000} s extra at most`);
    }
    this.#prune(receivedAtMs);
    this.#samples.push({ at: receivedAtMs, ahead: Math.min(ahead, SKEW_CAP_MS) });
  }

  /** Milliseconds to add to a due time, never negative. */
  ms(nowMs: number): number {
    this.#prune(nowMs);
    return this.#samples.reduce((max, s) => Math.max(max, s.ahead), 0);
  }

  /**
   * The smallest value in the window: the sample with the least receipt latency in it, so the closest to the true offset
   * and never under it. Negative when the chain's clock is ahead, 0 without samples; never more than `ms`.
   */
  offsetMs(nowMs: number): number {
    this.#prune(nowMs);
    return this.#samples.length === 0 ? 0 : Math.min(...this.#samples.map((s) => s.ahead));
  }

  #prune(nowMs: number): void {
    this.#samples = this.#samples.filter((s) => nowMs - s.at <= SKEW_WINDOW_MS);
  }
}

/** Startup check: refuses a table whose contract timeouts leave the server no safe room. */
export function checkTableTimeouts(table: number, config: OnChainTableConfig, options: Pick<LoopOptions, "seedWaitMs">): void {
  if (config.actTimeout < MIN_ACT_TIMEOUT_SECONDS) {
    throw new Error(`Table ${table}: actTimeout is ${config.actTimeout} s on the chain, under the ${MIN_ACT_TIMEOUT_SECONDS} s minimum`);
  }
  const needed = Math.ceil(options.seedWaitMs / 1000) + SEED_TIMEOUT_ROOM_SECONDS;
  if (config.seedTimeout < needed) {
    throw new Error(
      `Table ${table}: seedTimeout is ${config.seedTimeout} s on the chain, under the ${needed} s needed (the seed wait of ${options.seedWaitMs} ms plus ${SEED_TIMEOUT_ROOM_SECONDS} s)`,
    );
  }
}
