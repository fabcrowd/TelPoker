import { parseWeiString, type PublicTableState } from "@telcoinpoker/shared";
import { cardName } from "../../components/table/CardFace";
import { botName } from "../botMark";
import { unitText } from "./amounts";
import { STREET_NAMES, type LogEntry } from "./actionLog";

/** The words for the polite live region (UI-DESIGN 13): whose turn it is, what is owed and what is on the board. */
export function announcement(state: PublicTableState, mySeat: number | null): string {
  const hand = state.hand;
  if (!hand) return "Waiting for a hand to start.";
  const parts: string[] = [];
  const turn = hand.turn;
  if (turn && turn.seat === mySeat) {
    const owed = turn.legal.call === null ? "Check is free." : `${unitText(parseWeiString(turn.legal.call))} to call.`;
    parts.push(`Your turn. ${owed} Pot ${unitText(parseWeiString(hand.pot))}.`);
  } else if (turn) {
    const seat = state.seats.find((s) => s.seat === turn.seat);
    parts.push(`${seat ? botName(seat.username, seat.bot) : `Seat ${turn.seat + 1}`} to act.`);
  }
  if (hand.board.length > 0) parts.push(`Board: ${hand.board.map(cardName).join(", ")}.`);
  return parts.join(" ");
}

const VERBS: Record<string, (text: string) => string> = {
  fold: () => "folds",
  check: () => "checks",
  call: (t) => `calls ${t.replace("Call ", "")}`,
  bet: (t) => `bets ${t.replace("Bet ", "")}`,
  raise: (t) => `raises to ${t.replace("Raise to ", "")}`,
  allin: (t) => `is all in for ${t.replace("All in ", "")}`,
  sb: (t) => `posts the small blind ${t.replace("Small blind ", "")}`,
  bb: (t) => `posts the big blind ${t.replace("Big blind ", "")}`,
};

/** One spoken sentence per new event (an action, a street dealt), for the polite event region. */
export function eventAnnouncements(fresh: readonly LogEntry[]): string {
  return fresh
    .map((e) => {
      if (e.type === "action") return `${botName(e.username, e.bot)} ${(VERBS[e.tag.kind] ?? (() => e.tag.text))(e.tag.text)}.`;
      return e.board.length > 0 ? `${STREET_NAMES[e.street] ?? "Street"}: ${e.board.map(cardName).join(", ")}.` : "";
    })
    .filter((x) => x !== "")
    .join(" ");
}
