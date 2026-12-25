// Feeds the table's settled hands into the statistics store (PLAN 3.11). The table never waits for it: record() only
// queues, the writes run one after the other in the background, and a write that keeps failing is logged and dropped.
import type { HandActionView } from "@telcoinpoker/shared";
import type { HandReveal, HandSource } from "../repos/stats";
import type { HandAction, HandRecord, Street } from "../stats/types";
import { HandRecordError } from "../stats/validate";
import { safeReason, type SettledHand, type SettledHandSink } from "./types";

export interface HandStore {
  /** Stores a hand once: false when its id was already stored. */
  ingestHand(hand: HandRecord & HandReveal, source: HandSource): Promise<boolean>;
}

export interface HandRecorderDeps {
  store: HandStore;
  /** The deployment the hands belong to (chain and ledger): hand ids are unique only within one. */
  scope: string;
  logger: { warn(obj: object, msg: string): void };
  /** The wait before each retry; its length is the number of retries. */
  retryDelaysMs?: readonly number[];
  /** Longest one write attempt may take before it counts as failed. */
  attemptLimitMs?: number;
}

const RETRY_DELAYS_MS = [1_000, 5_000, 15_000, 60_000];
/** Above the time db/pg.ts allows for connecting plus one unanswered statement (25 s), so the database's own error comes first. */
const ATTEMPT_LIMIT_MS = 30_000;
/** Longest wait before a retry while a flush is waiting. */
const FLUSH_RETRY_MS = 250;
/** How long a stopping server waits for the last hands to be written. */
export const RECORDER_FLUSH_LIMIT_MS = 5_000;
const PG_UNDEFINED_TABLE = "42P01";

const STREETS: readonly Street[] = ["preflop", "flop", "turn", "river"];

function actionType(a: HandActionView, toMatch: bigint): HandAction["type"] {
  switch (a.kind) {
    case "smallBlind":
      return "postSmallBlind";
    case "bigBlind":
      return "postBigBlind";
    case "timeoutFold":
      return "fold";
    case "allIn":
      if (BigInt(a.to) <= toMatch) return "call";
      return toMatch === 0n ? "bet" : "raise";
    default:
      return a.kind;
  }
}

function toActions(hand: SettledHand): HandAction[] {
  let street = -1;
  let toMatch = 0n;
  return hand.actions.map((a) => {
    if (a.street !== street) {
      street = a.street;
      // Before the flop the full big blind is the bet to match, even when it was posted short.
      toMatch = street === 0 ? hand.bigBlind : 0n;
    }
    const type = actionType(a, toMatch);
    const to = BigInt(a.to);
    if (to > toMatch) toMatch = to;
    const base = { street: STREETS[a.street] as Street, seat: a.seat, type, amountWei: BigInt(a.amount) };
    return a.kind === "allIn" ? { ...base, allIn: true } : base;
  });
}

/** Takes the uncalled chips out of the seat's last actions. They can exceed the last one: a call of a big blind posted short. */
function withoutUncalled(actions: readonly HandAction[], seat: number, uncalled: bigint): HandAction[] {
  let left = uncalled;
  return [...actions]
    .reverse()
    .map((a) => {
      if (a.seat !== seat || left === 0n) return a;
      const cut = a.amountWei < left ? a.amountWei : left;
      left -= cut;
      return { ...a, amountWei: a.amountWei - cut };
    })
    .reverse();
}

/**
 * The uncalled bet counts neither as committed nor as collected: with it, a seat that shoved, was called for less and lost
 * would count as having won at showdown. Net is the same either way. The hand fee is not part of the record (PLAN 3.11).
 */
export function toHandRecord(hand: SettledHand & HandReveal, scope: string): HandRecord & HandReveal {
  const top = hand.seats.reduce((a, b) => (b.committed > a.committed ? b : a)).seat;
  const back = (seat: number): bigint => (seat === top ? hand.uncalled : 0n);
  const live = hand.seats.filter((s) => !s.folded).map((s) => s.seat);
  return {
    handId: `${scope}:${hand.handId}`,
    tableId: `${scope}:${hand.table}`,
    endedAt: hand.endedAt,
    bigBlindWei: hand.bigBlind,
    lastStreetDealt: STREETS[hand.boardCount === 0 ? 0 : hand.boardCount - 2] as Street,
    seats: hand.seats.map((s) => ({ seat: s.seat, player: s.owner.toLowerCase() as `0x${string}` })),
    actions: withoutUncalled(toActions(hand), top, hand.uncalled),
    showdownSeats: live.length > 1 ? live : [],
    results: hand.seats.map((s) => ({
      seat: s.seat,
      committedWei: s.committed - back(s.seat),
      collectedWei: s.payout - back(s.seat),
    })),
    rakeWei: hand.rake,
    board: hand.board,
    settleTxHash: hand.settleTxHash,
    holes: hand.holes,
  };
}

export class HandRecorder implements SettledHandSink {
  readonly #deps: HandRecorderDeps;
  readonly #delays: readonly number[];
  readonly #waiting = new Set<string>();
  #tail: Promise<void> = Promise.resolve();
  #flushing = false;
  #gaveUp = false;
  #missingTableLogged = false;
  #endPause: (() => void) | null = null;

  constructor(deps: HandRecorderDeps) {
    this.#deps = deps;
    this.#delays = deps.retryDelaysMs ?? RETRY_DELAYS_MS;
  }

  record(hand: SettledHand): void {
    this.#waiting.add(hand.handId);
    this.#tail = this.#tail.then(() => this.#write(hand));
  }

  /** Waits for the queued hands, at most `limitMs`. False when some were not written by then; they are logged and dropped. */
  async flush(limitMs = RECORDER_FLUSH_LIMIT_MS): Promise<boolean> {
    this.#flushing = true;
    this.#endPause?.();
    let handle: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<false>((resolve) => {
      handle = setTimeout(() => resolve(false), Math.max(0, limitMs));
    });
    const done = await Promise.race([this.#tail.then(() => true as const), limit]);
    clearTimeout(handle);
    if (!done) {
      this.#gaveUp = true;
      this.#deps.logger.warn({ handIds: [...this.#waiting] }, "stopped before these hands were recorded in the statistics");
    }
    return done;
  }

  /**
   * One write attempt, at most the attempt limit long. A late attempt is not cancelled and may still finish beside its
   * retry; the store inserts a hand id once and its facts in the same transaction, so only one of them counts.
   */
  async #attempt(hand: SettledHand, attempt: number): Promise<void> {
    const limitMs = this.#deps.attemptLimitMs ?? ATTEMPT_LIMIT_MS;
    let handle: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      handle = setTimeout(() => {
        this.#deps.logger.warn({ table: hand.table, handId: hand.handId, attempt, limitMs }, "writing a hand to the statistics timed out");
        reject(new Error(`no answer from the database in ${limitMs} ms`));
      }, limitMs);
    });
    try {
      await Promise.race([this.#deps.store.ingestHand(toHandRecord(hand, this.#deps.scope), "chain"), limit]);
    } finally {
      clearTimeout(handle);
    }
  }

  /** Never rejects: the next hand in the queue runs after it. */
  async #write(hand: SettledHand): Promise<void> {
    for (let attempt = 0; !this.#gaveUp; attempt++) {
      try {
        await this.#attempt(hand, attempt + 1);
        break;
      } catch (error) {
        const missingTable = (error as { code?: unknown } | null)?.code === PG_UNDEFINED_TABLE;
        const delay = this.#delays[attempt];
        // A retry cannot help a record the store refuses or a database without the tables.
        if (missingTable || error instanceof HandRecordError || delay === undefined) {
          if (!missingTable || !this.#missingTableLogged) {
            this.#deps.logger.warn({ table: hand.table, handId: hand.handId, reason: safeReason(error) }, "hand not recorded in the statistics");
          }
          this.#missingTableLogged ||= missingTable;
          break;
        }
        await this.#pause(delay);
      }
    }
    this.#waiting.delete(hand.handId);
  }

  #pause(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(handle);
        this.#endPause = null;
        resolve();
      };
      const handle = setTimeout(done, this.#flushing ? Math.min(ms, FLUSH_RETRY_MS) : ms);
      this.#endPause = done;
    });
  }
}
