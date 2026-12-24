import { parseWeiString, type HandResultView } from "@telcoinpoker/shared";
import { botName } from "../botMark";
import { unitText } from "./amounts";
import { handDescription } from "./handName";
import { potWinners } from "./heldResult";
import { readPots } from "./serverFields";
import { wholeHandShown } from "./shownCards";

// A result's rows are numbered by the seats of that hand, and a seat may have changed hands since: rows are matched by name.

/** The seat of my row in a finished hand, wherever I sit now; null when I was not in it. */
export function resultSeatOf(result: HandResultView | null, username: string | null): number | null {
  return result?.seats.find((s) => s.username === username)?.seat ?? null;
}

/** True when somebody else than the player of this seat's row sits there now: the row is not theirs. */
export function takenSince(result: HandResultView, seats: readonly { seat: number; username: string }[], seat: number): boolean {
  const now = seats.find((s) => s.seat === seat);
  return now !== undefined && result.seats.some((r) => r.seat === seat && r.username !== now.username);
}

/**
 * The lines under the pot after a hand ("Main pot: bob wins 4.00 with a flush"), one per pot when the server names the pots,
 * else one line from the payouts. A single pot carries no "Main pot:" in front. A hand is named only when it lies face up at the table: a mucked winner keeps it a secret here.
 */
export function resultLines(result: HandResultView, mySeat: number | null, format: (wei: string | bigint) => string = unitText): string[] {
  if (result.voided) return ["The hand was voided and everyone was refunded."];
  const name = (seat: number): string => {
    if (seat === mySeat) return "You";
    const found = result.seats.find((s) => s.seat === seat);
    return found ? botName(found.username, found.bot) : `Seat ${seat + 1}`;
  };
  const nameOf = (seat: number): string | null => {
    const row = result.seats.find((s) => s.seat === seat);
    const hole = row !== undefined && wholeHandShown(row) ? row.hole : null;
    return hole && result.board.length === 5 ? handDescription([...hole, ...result.board]) : null;
  };
  const wins = (seat: number): string => (seat === mySeat ? "You win" : `${name(seat)} wins`);
  const pots = readPots(result);
  if (pots !== null) {
    return pots.map((pot, k) => {
      const label = pots.length === 1 ? "" : k === 0 ? "Main pot: " : pots.length === 2 ? "Side pot: " : `Side pot ${k}: `;
      const first = pot.winners[0];
      if (pot.winners.length === 1 && first) {
        const hand = nameOf(first.seat);
        return `${label}${wins(first.seat)} ${format(first.amount)}${hand ? ` with ${hand}` : ""}`;
      }
      const total = pot.winners.reduce((a, w) => a + parseWeiString(w.amount), 0n);
      return `${label}${pot.winners.map((w) => name(w.seat)).join(" and ")} split ${format(total)}`;
    });
  }
  const won = potWinners(result);
  const [first] = won;
  if (!first) return [];
  if (won.length === 1) {
    const hand = nameOf(first.seat);
    return [`${wins(first.seat)} ${format(first.amount)}${hand ? ` with ${hand}` : ""}`];
  }
  const total = won.reduce((a, s) => a + s.amount, 0n);
  return [`${won.map((s) => name(s.seat)).join(" and ")} split ${format(total)}`];
}

/** The player's own line for the action area, in the past tense: what they won, else who won. Null after a void. */
export function handSummary(result: HandResultView, mySeat: number | null, format?: (wei: string | bigint) => string): string | null {
  if (result.voided) return null;
  const lines = resultLines(result, mySeat, format).map((line) => line.replace(/ wins? (?=[0-9])/, " won "));
  const mine = lines.filter((line) => /(^|: |and )You /.test(line) || line.includes("You and "));
  return (mine.length > 0 ? mine : lines).join(" · ") || null;
}
