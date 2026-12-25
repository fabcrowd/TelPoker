// The end of a hand: the engine settles it, and only the hands a showdown turns up are named in the result.
import { potViews, rank7, settle, shownAtShowdown, type HandResultView } from "@telcoinpoker/shared";
import { HERO_POS, PLAYERS } from "./constants";
import type { LiveHand } from "./types";

export function finishHand(handNo: number, hand: LiveHand): { result: HandResultView; stacks: readonly bigint[] } {
  const { engine, holes } = hand;
  const board = hand.fullBoard.slice(0, engine.boardCount);
  // A hand that ends with everyone else folded has no full board and nothing to compare.
  const contested = engine.folded.filter((folded) => !folded).length > 1;
  const scores = holes.map((hole, pos) => (contested && engine.folded[pos] !== true ? rank7([...hole, ...board]) : 0));
  const settled = settle(engine, scores);
  const potWinners = new Set(settled.pots.flatMap((pot) => pot.winners.map((w) => w.pos)));
  const shown = shownAtShowdown({ engine, scores, potWinners, actions: hand.actions });
  const result: HandResultView = {
    handId: String(handNo),
    voided: false,
    board,
    rake: settled.rake.toString(),
    uncalled: settled.uncalled.toString(),
    pots: potViews(settled.pots, engine.seatNumbers),
    seats: PLAYERS.map((player, pos) => {
      const faceUp = shown[pos] === true;
      const cards = holes[pos] as [number, number];
      return {
        seat: player.seat,
        username: player.username,
        bot: player.persona !== null,
        folded: engine.folded[pos] as boolean,
        // Unlike a real table there is no chain to publish a mucked hand, so it is not handed out at all.
        hole: pos === HERO_POS || faceUp ? [cards[0], cards[1]] : null,
        shown: [faceUp, faceUp],
        committed: (engine.committed[pos] as bigint).toString(),
        payout: (settled.payouts[pos] as bigint).toString(),
      };
    }),
  };
  return { result, stacks: settled.state.stacks };
}
