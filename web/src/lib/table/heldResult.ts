import { parseWeiString, type HandResultView } from "@telcoinpoker/shared";
import { readPots } from "./serverFields";

export interface HeldAmounts {
  /** What is still in the middle: the pots not awarded yet. */
  pot: bigint;
  /** What each paid seat has received so far, on top of the stack the held state shows. */
  paid: Map<number, bigint>;
}

/**
 * The amounts to show while a finished hand is held on the felt: its state is from before the payout, so the page moves the pot to
 * the winners itself, pot by pot (`awarded` counts the pots already given out). A single pot counts as awarded at once.
 * Null after a void: everyone was refunded and nothing is won.
 */
export function heldAmounts(result: HandResultView, awarded: number): HeldAmounts | null {
  if (result.voided) return null;
  const pots = readPots(result) ?? [];
  const waiting = pots.length > 1 ? pots.slice(awarded) : [];
  const paid = new Map<number, bigint>();
  for (const s of result.seats) {
    const later = waiting.flatMap((p) => p.winners).reduce((sum, x) => (x.seat === s.seat ? sum + parseWeiString(x.amount) : sum), 0n);
    const now = parseWeiString(s.payout) - later;
    if (now > 0n) paid.set(s.seat, now);
  }
  return { pot: waiting.reduce((sum, p) => sum + parseWeiString(p.amount), 0n), paid };
}

/** What a finished hand paid a seat: chips won from a pot, or only the part of its own bet that nobody called. */
export interface SeatOutcome {
  kind: "won" | "returned";
  amount: bigint;
}

/** Null when the seat was paid nothing, and after a void. A server without `pots` still names the uncalled part, which goes back to the highest bettor. */
export function seatOutcome(result: HandResultView, seat: number): SeatOutcome | null {
  const row = result.seats.find((s) => s.seat === seat);
  if (result.voided || row === undefined) return null;
  const payout = parseWeiString(row.payout);
  if (payout <= 0n) return null;
  const pots = readPots(result);
  const committed = parseWeiString(row.committed);
  const back = result.seats.every((s) => s.seat === seat || parseWeiString(s.committed) < committed) ? parseWeiString(result.uncalled) : 0n;
  const won = pots !== null ? pots.flatMap((p) => p.winners).reduce((sum, w) => (w.seat === seat ? sum + parseWeiString(w.amount) : sum), 0n) : payout - back;
  return won > 0n ? { kind: "won", amount: won } : { kind: "returned", amount: payout };
}
