import { z } from "zod";
import type { Mode } from "../../mode.js";
import type { Entry } from "../../results.js";
import type { ChainLog } from "../auditTypes.js";

// How fast the table played, from the chain's block timestamps (the audit's logs) and the server's own timing lines.
// Pure: the run hands in what it already read.

/** What the report needs of one "hand timing" line of the server (server/src/table/txTimings.ts). */
export interface ServerHandTiming {
  handId: string;
  /** From the send of openHand to the sight of settle's receipt. */
  openToSettleSeconds: number;
  /** Milliseconds from sent to seen of each transaction of the hand. */
  txMs: number[];
}

const TIMING_MSG = "hand timing";
const timingLine = z.object({ msg: z.literal(TIMING_MSG), handId: z.string(), openToSettleSeconds: z.number(), tx: z.array(z.object({ ms: z.number() })) });

/** The timing of a server output line, or null for any other line. */
export function parseTimingLine(line: string): ServerHandTiming | null {
  if (!line.includes(TIMING_MSG)) return null;
  try {
    const parsed = timingLine.safeParse(JSON.parse(line));
    return parsed.success ? { handId: parsed.data.handId, openToSettleSeconds: parsed.data.openToSettleSeconds, txMs: parsed.data.tx.map((t) => t.ms) } : null;
  } catch {
    return null;
  }
}

/** Puts whole lines together from output chunks, which may end in the middle of one. */
export function lineSplitter(onLine: (line: string) => void): { push(text: string): void; end(): void } {
  let rest = "";
  return {
    push(text) {
      const parts = (rest + text).split(/\r?\n/);
      rest = parts.pop() ?? "";
      parts.forEach(onLine);
    },
    end() {
      if (rest !== "") onLine(rest);
      rest = "";
    },
  };
}

export interface Spread {
  median: number;
  p90: number;
  samples: number;
}

export interface SpeedReport {
  mode: Mode;
  /** Hands opened in this session. */
  hands: number;
  settled: number;
  voided: number;
  /** Seconds. A voided hand is in none of the durations: it ends after a timeout, which says nothing about the table's speed. */
  openToOpen: Spread | null;
  openToSettle: Spread | null;
  serverOpenToSettle: Spread | null;
  /** Milliseconds. */
  txSentToSeen: Spread | null;
  txPerHand: Spread | null;
  settleToAction: Spread | null;
}

export interface SpeedInput {
  mode: Mode;
  logs: readonly ChainLog[];
  server: readonly ServerHandTiming[];
  /** The session's first block: a resumed table's earlier hands are not timed. */
  fromBlock?: bigint;
}

/** Nearest rank, as the server computes its own. */
function spread(values: readonly number[]): Spread | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number): number => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] as number;
  return { median: at(0.5), p90: at(0.9), samples: sorted.length };
}

const byChainOrder = (a: ChainLog, b: ChainLog): number => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1);

export function speedOf(input: SpeedInput): SpeedReport {
  const sorted = [...input.logs].sort(byChainOrder);
  const hands = sorted
    .filter((l) => l.name === "HandOpened" && l.blockNumber >= (input.fromBlock ?? 0n))
    .map((open) => {
      const own = sorted.filter((l) => l.args.handId === open.args.handId);
      const time = (log: ChainLog | undefined): number | null => (log === undefined ? null : Number(log.timestamp));
      return {
        open: Number(open.timestamp),
        settled: time(own.find((l) => l.name === "HandSettled")),
        voided: own.some((l) => l.name === "HandVoided"),
        firstAction: time(own.find((l) => l.name === "Acted" && l.args.timedOut !== true)),
        transactions: new Set(own.map((l) => l.txHash)).size,
      };
    });
  const done = hands.flatMap((h, i) => (h.settled === null ? [] : [{ ...h, settled: h.settled, next: hands[i + 1] }]));
  return {
    mode: input.mode,
    hands: hands.length,
    settled: done.length,
    voided: hands.filter((h) => h.voided).length,
    openToOpen: spread(done.flatMap((h) => (h.next === undefined ? [] : [h.next.open - h.open]))),
    openToSettle: spread(done.map((h) => h.settled - h.open)),
    serverOpenToSettle: spread(input.server.map((s) => s.openToSettleSeconds)),
    txSentToSeen: spread(input.server.flatMap((s) => s.txMs)),
    txPerHand: spread(done.map((h) => h.transactions)),
    settleToAction: spread(done.flatMap((h) => (h.next === undefined || h.next.firstAction === null ? [] : [h.next.firstAction - h.settled]))),
  };
}

const NOT_AVAILABLE = "not available";
const CHAIN = "block timestamps";

interface Row {
  id: string;
  label: string;
  value: Spread | null;
  unit: "s" | "ms" | "transactions";
  p90: boolean;
  source: string;
}

const rowsOf = (r: SpeedReport): Row[] => [
  { id: "openToOpen", label: "openHand to the next openHand", value: r.openToOpen, unit: "s", p90: true, source: CHAIN },
  { id: "openToSettle", label: "openHand to settle", value: r.openToSettle, unit: "s", p90: false, source: CHAIN },
  { id: "serverOpenToSettle", label: "openHand to settle, as the server saw it", value: r.serverOpenToSettle, unit: "s", p90: false, source: "server" },
  { id: "txSentToSeen", label: "transaction sent to seen", value: r.txSentToSeen, unit: "ms", p90: true, source: "server" },
  { id: "txPerHand", label: "transactions per hand", value: r.txPerHand, unit: "transactions", p90: true, source: "hand events" },
  { id: "settleToAction", label: "settle to the next hand's first player action", value: r.settleToAction, unit: "s", p90: false, source: CHAIN },
];

/** The block a run prints at its end. Every line names the mode, so a fork number is never read as a real one. */
export function speedLines(r: SpeedReport): string[] {
  const line = (row: Row): string => {
    if (row.value === null) return `${row.label}: ${NOT_AVAILABLE}`;
    const unit = row.unit === "transactions" ? "" : ` ${row.unit}`;
    const p90 = row.p90 ? `, p90 ${row.value.p90}${unit}` : "";
    return `${row.label}: median ${row.value.median}${unit}${p90} (${row.value.samples} sample${row.value.samples === 1 ? "" : "s"}, ${row.source})`;
  };
  return ["Speed:", ...[`hands timed: ${r.hands} (${r.settled} settled, ${r.voided} voided)`, ...rowsOf(r).map(line)].map((text) => `  [${r.mode}] ${text}`)];
}

/** The same numbers for the results file. */
export function speedEntries(r: SpeedReport, date: string = new Date().toISOString()): Entry[] {
  const conditions = `${r.mode}${r.mode === "fork" ? " (anvil, block time 1 s: not the real chain's speed)" : ""}; ${r.settled} settled and ${r.voided} voided hands of this session`;
  const entry = (id: string, label: string, value: string, unit: string, samples: number, method: string): Entry => ({
    id: `table.speed.${id}`, label, value, unit, sampleSize: Math.max(samples, 1), method, conditions, date,
  });
  return [
    entry("hands", "Hands timed", String(r.hands), "hands", r.hands, "HandOpened events of this session"),
    ...rowsOf(r).flatMap((row) =>
      (row.p90 ? (["median", "p90"] as const) : (["median"] as const)).map((stat) =>
        entry(`${row.id}.${stat}`, `${row.label} (${stat})`, row.value === null ? NOT_AVAILABLE : String(row.value[stat]), row.unit, row.value?.samples ?? 0, `nearest-rank ${stat}, from ${row.source}; voided hands are left out`),
      ),
    ),
  ];
}
