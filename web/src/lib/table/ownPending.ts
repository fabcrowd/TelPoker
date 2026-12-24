import { parseWeiString, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";
import { SERVER_TAGS, type ActionTag } from "./actionLog";
import type { ServerAction } from "./serverFields";

/**
 * The tag the tracker gives my own action once the chain confirms it, built from the press alone.
 * `action` is 0 fold, 1 check, 2 call, 3 bet or raise; `amount` is the street total of a bet or raise (wei).
 */
export function ownPending(action: 0 | 1 | 2 | 3, amount: bigint, hand: NonNullable<PublicTableState["hand"]>, seat: PublicSeatView): ActionTag {
  const stack = parseWeiString(seat.stack);
  const streetBet = parseWeiString(seat.streetBet);
  const betToMatch = parseWeiString(hand.betToMatch);
  const owed = betToMatch - streetBet < stack ? betToMatch - streetBet : stack;
  const added = action === 2 ? owed : action === 3 ? amount - streetBet : 0n;
  const to = streetBet + added;
  const name: ServerAction["kind"] = action === 0 ? "fold" : action === 1 ? "check" : added >= stack ? "allIn" : action === 2 ? "call" : betToMatch === 0n ? "bet" : "raise";
  const [kind, text] = SERVER_TAGS[name](added, to);
  return action < 2 ? { kind, text } : { kind, text, added, to };
}
