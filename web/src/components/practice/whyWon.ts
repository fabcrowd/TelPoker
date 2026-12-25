// One line for a learner: why the finished hand went as it did, seen from the viewer. It says only what the engine's ranking
// shows, and nothing where a short line would not be true.
import { rank7, type HandResultView } from "@telcoinpoker/shared";
import { handDescription, handName, RANK_WORDS } from "../../lib/table/handName";

/** How many of a score's leading ranks a hand's description names, by category; a difference after them is a kicker's. */
const NAMED_RANKS = [1, 1, 2, 1, 1, 1, 2, 1, 1];
const BOARD_SIZE = 5;
const SCORE_RANKS = 5;

interface Hand {
  /** Whose it is, as a sentence starts and as it goes on: "Your" and "your", or "Ada's" twice. */
  owner: string;
  object: string;
  cards: number[];
}

const rankAt = (score: number, i: number): number => (score >> (16 - 4 * i)) & 15;

/** "two pair, kings and eights", "pair of kings", "straight, six high". */
const bare = (cards: number[]): string => handDescription(cards)!.replace(/^a /, "");

function compare(winner: Hand, loser: Hand): string {
  const high = rank7(winner.cards);
  const low = rank7(loser.cards);
  if (high >> 20 !== low >> 20) return `${winner.owner} ${handName(winner.cards)!.toLowerCase()} beats ${loser.object} ${handName(loser.cards)!.toLowerCase()}.`;
  let at = 0;
  while (at < SCORE_RANKS - 1 && rankAt(high, at) === rankAt(low, at)) at += 1;
  if (at < NAMED_RANKS[high >> 20]!) {
    const first = bare(winner.cards);
    return `${winner.owner} ${first}${first.includes(",") ? "," : ""} beats ${loser.object} ${bare(loser.cards)}.`;
  }
  return `You both have ${handDescription(loser.cards)}. ${winner.owner} ${RANK_WORDS[rankAt(high, at)]} beats ${loser.object} ${RANK_WORDS[rankAt(low, at)]}.`;
}

const together = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function whyWon(result: HandResultView, mySeat: number): string | null {
  const me = result.seats.find((s) => s.seat === mySeat);
  if (result.voided || !me || me.folded || me.hole === null) return null;
  const others = result.seats.filter((s) => s.seat !== mySeat && !s.folded);
  if (others.length === 0) return "Everyone else folded, so you win without showing your cards.";
  const pots = result.pots ?? [];
  if (result.board.length !== BOARD_SIZE || pots.length === 0) return null;
  const nameOf = (seat: number): string => result.seats.find((s) => s.seat === seat)!.username;
  const handOf = (seat: number): Hand | null => {
    const hole = result.seats.find((s) => s.seat === seat)?.hole;
    if (!hole) return null;
    const owner = seat === mySeat ? "Your" : `${nameOf(seat)}'s`;
    return { owner, object: seat === mySeat ? "your" : owner, cards: [...hole, ...result.board] };
  };
  const mine = handOf(mySeat)!;

  const winners = pots.map((pot) => pot.winners.map((w) => w.seat));
  const won = winners.filter((seats) => seats.includes(mySeat));
  // The first pot is open to everyone still in, so its winner has beaten me.
  if (won.length === 0) {
    const best = handOf(winners[0]![0]!);
    return best ? compare(best, mine) : null;
  }
  // A pot I did not get may be one I could not win at all, so "you lost it" is not always true.
  if (won.length < winners.length) return null;

  const sharers = [...new Set(won.flat())].filter((seat) => seat !== mySeat);
  if (sharers.length > 0) {
    const sameEverywhere = won.every((seats) => seats.length === sharers.length + 1);
    return sameEverywhere ? `${together(["You", ...sharers.map(nameOf)])} have the same hand and split the pot.` : null;
  }
  const beaten = others.filter((s) => s.hole !== null).map((s) => handOf(s.seat)!);
  const best = beaten.sort((a, b) => rank7(b.cards) - rank7(a.cards))[0];
  return best ? compare(mine, best) : null;
}
