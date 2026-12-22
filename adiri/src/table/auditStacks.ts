import type { HandRecord } from "./auditHands.js";
import type { AuditInput } from "./auditTypes.js";

/**
 * Carries every seat's stack through the logs, in chain order: BoughtIn adds, SeatPaid empties the seat and must pay the
 * whole stack, and the end of a hand sets the replayed final stacks. Every stack in the next HandOpened must be the carried
 * one, so chips or a fee taken from the wrong seat are found although the hand's totals are right.
 */
export function stackLinkProblems(input: AuditInput, hands: readonly HandRecord[]): string[] {
  const problems: string[] = [];
  const records = new Map(hands.map((h) => [h.handId, h]));
  const stacks = new Map<number, bigint>();
  // Seats of a hand the replay could not finish (a problem of its own): nothing is known until the seat is paid out.
  const unknown = new Set<number>();
  for (const log of input.logs) {
    const seat = log.args.seat as number;
    if (log.name === "BoughtIn") stacks.set(seat, (stacks.get(seat) ?? 0n) + (log.args.amount as bigint));
    else if (log.name === "SeatPaid") {
      const stack = stacks.get(seat) ?? 0n;
      if (!unknown.has(seat) && log.args.amount !== stack) problems.push(`seat ${seat} was paid out ${String(log.args.amount)} at block ${log.blockNumber}, its stack was ${stack}`);
      stacks.delete(seat);
      unknown.delete(seat);
    } else if (log.name === "HandOpened") {
      const opened = log.args.stacks as readonly bigint[];
      (log.args.seats as readonly number[]).forEach((s, i) => {
        if (unknown.has(s)) return;
        const carried = stacks.get(s);
        if (carried === undefined) problems.push(`hand ${String(log.args.handId)}: seat ${s} opened with ${String(opened[i])}, but no buy-in of that seat is in the logs`);
        else if (carried !== opened[i]) problems.push(`hand ${String(log.args.handId)}: seat ${s} opened with ${String(opened[i])}, its last stack plus buy-ins is ${carried}`);
      });
    } else if (log.name === "HandSettled" || log.name === "HandVoided") {
      const record = records.get(log.args.handId as bigint);
      record?.seatNumbers.forEach((s, i) => {
        const final = record.finalStacks[i];
        if (final === undefined) unknown.add(s);
        else stacks.set(s, final);
      });
    }
  }
  return problems;
}
