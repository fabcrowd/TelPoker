// How long the relayer's transactions take, per hand. Function names, block numbers and times only: never calldata,
// cards, seeds or keys.
import type { CallKind } from "./relayer";

export interface TxTiming {
  kind: CallKind;
  /** Null for a call outside a hand (buy-in, leave, seat removal, rake sweep, fee claim). */
  handId: bigint | null;
  /** When the raw transaction was handed to the RPC, and when its receipt was first seen. */
  sentAtMs: number;
  seenAtMs: number;
  blockNumber: bigint;
  /** Unix seconds; null when the block could not be read. */
  blockTimestamp: number | null;
}

interface TxLine {
  fn: CallKind;
  /** Milliseconds from sent to seen. */
  ms: number;
  block: string;
  blockTime: number | null;
}

export interface HandTimingLine {
  table: number;
  handId: string;
  /** From the send of openHand to the sight of settle's receipt. */
  openToSettleSeconds: number;
  txCount: number;
  tx: TxLine[];
  /** The relayer's calls outside any hand since the previous line. */
  outside: TxLine[];
  /** Over the table's hands still in memory. */
  handsTimed: number;
  medianHandSeconds: number;
  medianTxMs: number;
  p90TxMs: number;
}

/** Hands kept in memory, open and finished each. */
const MAX_HANDS = 100;
const MAX_OUTSIDE = 100;

/** Nearest-rank percentile of a non-empty list. */
function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] as number;
}

const line = (t: TxTiming): TxLine => ({ fn: t.kind, ms: t.seenAtMs - t.sentAtMs, block: t.blockNumber.toString(), blockTime: t.blockTimestamp });

export class TxTimings {
  #open = new Map<bigint, TxTiming[]>();
  #outside: TxTiming[] = [];
  #finished: { table: number; seconds: number; tx: TxTiming[] }[] = [];

  record(tx: TxTiming): void {
    if (tx.handId === null) {
      this.#outside = [...this.#outside, tx].slice(-MAX_OUTSIDE);
      return;
    }
    this.#open.set(tx.handId, [...(this.#open.get(tx.handId) ?? []), tx]);
    // A voided or abandoned hand is never finished here: the oldest goes.
    if (this.#open.size > MAX_HANDS) this.#open.delete(this.#open.keys().next().value as bigint);
  }

  /** The log line of a settled hand; null when nothing was recorded for it. */
  finish(table: number, handId: bigint): HandTimingLine | null {
    const tx = this.#open.get(handId);
    if (tx === undefined) return null;
    this.#open.delete(handId);
    const seconds = ((tx.at(-1) as TxTiming).seenAtMs - (tx[0] as TxTiming).sentAtMs) / 1000;
    this.#finished = [...this.#finished, { table, seconds, tx }].slice(-MAX_HANDS);
    const outside = this.#outside.map(line);
    this.#outside = [];
    const hands = this.#finished.filter((h) => h.table === table);
    const latencies = hands.flatMap((h) => h.tx.map((t) => t.seenAtMs - t.sentAtMs));
    return {
      table,
      handId: handId.toString(),
      openToSettleSeconds: seconds,
      txCount: tx.length,
      tx: tx.map(line),
      outside,
      handsTimed: hands.length,
      medianHandSeconds: percentile(hands.map((h) => h.seconds), 0.5),
      medianTxMs: percentile(latencies, 0.5),
      p90TxMs: percentile(latencies, 0.9),
    };
  }
}
