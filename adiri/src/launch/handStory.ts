import type { ChainLog } from "../table/auditTypes.js";

// Pure readings of a hand's events, for the rehearsal's report.

const inOrder = (logs: readonly ChainLog[]): ChainLog[] => [...logs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1));
const ofHand = (logs: readonly ChainLog[], handId: string): ChainLog[] => inOrder(logs).filter((l) => String(l.args.handId) === handId);

export interface TimedOutTurn {
  handId: string;
  seat: number;
  /** Seconds of block time since the hand's event before it. */
  waited: number;
  /** "leaving": the seat had asked to leave, and the contract then lets anyone end its turn at once. "clock": the act clock ran out. */
  why: "leaving" | "clock" | "unexplained";
}

/** Every turn that a timeout ended, with the reason the contract accepted it. */
export function timedOutTurns(logs: readonly ChainLog[], actTimeoutSeconds: number): TimedOutTurn[] {
  const sorted = inOrder(logs);
  return sorted.flatMap((log, at) => {
    if (log.name !== "Acted" || log.args.timedOut !== true) return [];
    const earlier = sorted.slice(0, at);
    const own = earlier.filter((l) => l.args.handId === log.args.handId);
    const seat = Number(log.args.seat);
    const opened = own.find((l) => l.name === "HandOpened");
    const leaving = opened !== undefined && earlier.slice(earlier.indexOf(opened)).some((l) => l.name === "LeaveRequested" && Number(l.args.seat) === seat);
    const waited = Number(log.timestamp - (own.at(-1)?.timestamp ?? log.timestamp));
    return [{ handId: String(log.args.handId), seat, waited, why: leaving ? "leaving" as const : waited >= actTimeoutSeconds ? "clock" as const : "unexplained" as const }];
  });
}

export function timedOutLine(t: TimedOutTurn): string {
  const why = { leaving: "the seat had asked to leave, so its turn could be ended at once", clock: "the act clock ran out", unexplained: "NOT EXPLAINED: the seat was not leaving and its clock had not run out" }[t.why];
  return `Timed-out turn: hand ${t.handId} seat ${t.seat}, ${t.waited} s after the hand's last step: ${why}`;
}

/** What happened to a hand from a moment on: each event with the seconds since that moment. */
export function handSteps(logs: readonly ChainLog[], handId: string, fromSeconds: number): string[] {
  return ofHand(logs, handId).filter((l) => Number(l.timestamp) >= fromSeconds).map((l) => {
    const what = l.name === "Acted" ? `turn of seat ${String(l.args.seat)} ${l.args.timedOut === true ? "timed out" : "played"}` : l.name === "HandVoided" ? `voided, reason ${String(l.args.reason)}` : l.name;
    return `+${Number(l.timestamp) - fromSeconds} s ${what}`;
  });
}
