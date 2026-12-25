// Frozen copy of server/src/bot/strategy.ts at commit 9d5ec74, kept to reproduce the "before" figures of the
// statistics harness (BOT_STATS_BEFORE=1). Do not change it.
//
// How a house bot plays its cards. Pure: its own two cards, the public table state and a random source in, one move out.
// Before the flop it plays a hand chart; everywhere it weighs a call by its share of the pot, estimated by dealing out
// the unknown cards, against the price. What opponents have done narrows the hands they are dealt in that estimate.
import { rank7, rankOf, suitOf, type HandActionView, type PublicHandView, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";

export interface Move {
  /** 0 fold, 1 check, 2 call, 3 raise-to. */
  action: 0 | 1 | 2 | 3;
  amount: bigint;
}

/** What the bot assumes of an opponent's cards. */
export interface OpponentRead {
  /** The best share of all starting hands they may hold: 1 is any two cards. */
  range: number;
  /** Their hand is the best of this many on the board: 1 without a bet after the flop, more for each bet, and more again for a big one. */
  strength: number;
}

const DECK_SIZE = 52;
const BOARD_SIZE = 5;
const FLOP_SIZE = 3;
const TRIALS = 500;
/** Draws from an opponent's range before any two cards are taken. */
const MAX_REDRAWS = 60;

/** Share of starting hands opened, by opponents still in the hand (one, two, ...); the last entry holds for more. */
const OPEN_RANGE = [0.6, 0.42, 0.34, 0.27, 0.2] as const;
/** Share of starting hands that raise again, by the raises already made (one, two, more). */
const RERAISE_RANGE = [0.07, 0.03, 0.015] as const;
/** A raise over a raise before the flop goes to this many times the price. */
const RERAISE_FACTOR = 3n;
const RANGE_LIMP = 0.8;
const RANGE_CALLED_RAISE = 0.5;
const RANGE_RAISED = 0.4;
const RANGE_RERAISED = 0.15;
const RANGE_BIG_COMMITMENT = 0.2;
/** This many big blinds in before the flop are a big commitment. */
const BIG_COMMITMENT_BB = 12n;
const MAX_STRENGTH = 4;

/** Share of the pot needed above the price of a call while more bets can follow; none when the call ends the betting. */
const CALL_MARGIN = 0.04;
/** A value bet needs a fair share of the pot plus this part of the rest; a raise over a bet needs more. */
const BET_EDGE = 0.3;
const RAISE_EDGE = 0.55;
const BLUFF_ODDS = 0.12;
/** Bet sizes in percent of the pot. */
const VALUE_BET_PERCENT = 66n;
const BLUFF_BET_PERCENT = 50n;
/** A raise that would commit this percentage of what the bot has left is made all-in. */
const COMMIT_PERCENT = 70n;

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);
const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/** Chen's score of a starting hand; higher is better. */
export function chenScore(a: number, b: number): number {
  const high = Math.max(rankOf(a), rankOf(b));
  const low = Math.min(rankOf(a), rankOf(b));
  const points = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10][high] as number;
  if (high === low) return Math.max(points * 2, 5);
  const gap = high - low - 1;
  const penalty = [0, 1, 2, 4][gap] ?? 5;
  // Close cards under a queen make more straights.
  const straightBonus = gap <= 1 && high < 10 ? 1 : 0;
  return points + (suitOf(a) === suitOf(b) ? 2 : 0) - penalty + straightBonus;
}

/** Share of all starting hands with a better score, by score. */
const SHARE_BETTER = ((): ReadonlyMap<number, number> => {
  const counts = new Map<number, number>();
  let total = 0;
  for (let a = 0; a < DECK_SIZE; a++) {
    for (let b = a + 1; b < DECK_SIZE; b++) {
      const score = chenScore(a, b);
      counts.set(score, (counts.get(score) ?? 0) + 1);
      total += 1;
    }
  }
  const shares = new Map<number, number>();
  let better = 0;
  for (const [score, count] of [...counts].sort((x, y) => y[0] - x[0])) {
    shares.set(score, better / total);
    better += count;
  }
  return shares;
})();

/** Where a starting hand stands: 0 is the best, near 1 the worst. */
export const handPercentile = (a: number, b: number): number => SHARE_BETTER.get(chenScore(a, b)) as number;

export interface Deal {
  hands: [number, number][];
  /** The full board of five. */
  board: number[];
}

/** Deals the cards the bot cannot see, at random, as often as it is called: each opponent's hand and the rest of the board. */
export function dealer(hole: readonly [number, number], board: readonly number[], opponents: readonly OpponentRead[], rng: () => number): () => Deal {
  const known = new Set([...hole, ...board]);
  const deck = Array.from({ length: DECK_SIZE }, (_, i) => i).filter((c) => !known.has(c));
  /** The first `live` places of the deck are still to be dealt. */
  let live = deck.length;
  const draw = (): number => {
    const i = Math.min(Math.floor(rng() * live), live - 1);
    const card = deck[i] as number;
    live -= 1;
    deck[i] = deck[live] as number;
    deck[live] = card;
    return card;
  };
  const drawHand = (range: number): [number, number] => {
    for (let tries = 0; ; tries++) {
      const cards: [number, number] = [draw(), draw()];
      if (tries >= MAX_REDRAWS || handPercentile(...cards) < range) return cards;
      live += 2;
    }
  };
  /** Puts `back` into the live part again; `kept`, drawn just before or after it, stays out. */
  const handBack = (back: readonly number[], kept: readonly number[]): void => {
    [...back, ...kept].forEach((card, k) => (deck[live + k] = card));
    live += back.length;
  };
  const drawOpponent = ({ range, strength }: OpponentRead): [number, number] => {
    let best = drawHand(range);
    if (board.length < FLOP_SIZE) return best;
    for (let i = 1; i < strength; i++) {
      const other = drawHand(range);
      const better = rank7([...other, ...board]) > rank7([...best, ...board]);
      handBack(better ? best : other, better ? other : best);
      if (better) best = other;
    }
    return best;
  };
  return () => {
    live = deck.length;
    const hands = opponents.map(drawOpponent);
    const full = [...board];
    while (full.length < BOARD_SIZE) full.push(draw());
    return { hands, board: full };
  };
}

/** The bot's estimated share of the pot at showdown; a tie counts as its part of the split. */
export function equity(hole: readonly [number, number], board: readonly number[], opponents: readonly OpponentRead[], rng: () => number, trials = TRIALS): number {
  const next = dealer(hole, board, opponents, rng);
  let won = 0;
  for (let t = 0; t < trials; t++) {
    const { hands, board: full } = next();
    const mine = rank7([...hole, ...full]);
    const theirs = hands.map((cards) => rank7([...cards, ...full]));
    if (theirs.every((score) => score <= mine)) won += 1 / (1 + theirs.filter((score) => score === mine).length);
  }
  return won / trials;
}

interface StreetAction extends HandActionView {
  /** It set a higher price for the others, whatever its label: an all-in may be a call. */
  raised: boolean;
  /** It put in at least as much as the pot held before it. */
  potSize: boolean;
}

function readActions(actions: readonly HandActionView[], bigBlind: bigint): StreetAction[] {
  // The price before the flop is the big blind, even when a short stack posted less.
  const price = new Map<number, bigint>([[0, bigBlind]]);
  let pot = 0n;
  return [...actions]
    .sort((a, b) => a.seq - b.seq)
    .map((a) => {
      const before = price.get(a.street) ?? 0n;
      const to = BigInt(a.to);
      if (to > before) price.set(a.street, to);
      const potSize = BigInt(a.amount) >= pot;
      pot += BigInt(a.amount);
      return { ...a, raised: to > before, potSize };
    });
}

export function readOpponent(seat: number, actions: readonly HandActionView[], bigBlind: bigint): OpponentRead {
  const all = readActions(actions, bigBlind);
  const preflop = all.filter((a) => a.street === 0);
  const mine = preflop.filter((a) => a.seat === seat);
  const raises = preflop.filter((a) => a.raised);
  const lastRaise = raises.map((a) => a.seat).lastIndexOf(seat);
  let range = 1;
  if (lastRaise >= 0) {
    range = lastRaise > 0 ? RANGE_RERAISED : RANGE_RAISED;
    const most = mine.reduce((max, a) => (BigInt(a.to) > max ? BigInt(a.to) : max), 0n);
    if (most >= BIG_COMMITMENT_BB * bigBlind) range = Math.min(range, RANGE_BIG_COMMITMENT);
  } else if (mine.some((a) => a.kind === "call" || a.kind === "allIn")) {
    range = raises.length > 0 ? RANGE_CALLED_RAISE : RANGE_LIMP;
  }
  const bets = all.filter((a) => a.street > 0 && a.seat === seat && a.raised);
  return { range, strength: Math.min(1 + bets.length + bets.filter((a) => a.potSize).length, MAX_STRENGTH) };
}

interface Spot {
  state: PublicTableState;
  hand: PublicHandView;
  me: PublicSeatView;
  opponents: PublicSeatView[];
  bigBlind: bigint;
  /** What a call costs; 0 when a check is free. */
  owed: bigint;
  /** The chips the bot can win with a call, without what others bet beyond its stack. */
  pot: bigint;
  legal: NonNullable<PublicHandView["turn"]>["legal"];
}

const FOLD: Move = { action: 0, amount: 0n };
const CHECK: Move = { action: 1, amount: 0n };
const CALL: Move = { action: 2, amount: 0n };

/** A raise to `target`, kept inside the legal bounds; null when raising is not allowed or nobody is left to answer it. */
function raiseTo(s: Spot, target: bigint): Move | null {
  const { raiseMin, raiseMax } = s.legal;
  if (raiseMin === null || raiseMax === null || s.opponents.every((o) => o.allIn)) return null;
  const min = BigInt(raiseMin);
  const max = BigInt(raiseMax);
  // Whole small blinds, as a player would bet.
  const unit = BigInt(s.state.rules.smallBlind);
  let to = target - (target % unit);
  if (to < min) to = min;
  const street = BigInt(s.me.streetBet);
  if ((to - street) * 100n >= (max - street) * COMMIT_PERCENT) to = max;
  return { action: 3, amount: least(to, max) };
}

/** A bet or raise of `percent` of the pot as it stands after a call. */
const potSized = (s: Spot, percent: bigint): Move | null => raiseTo(s, BigInt(s.hand.betToMatch) + ((s.pot + s.owed) * percent) / 100n);

/** The share of the final pot the bot pays with a call: what it must win on average to break even. */
const priceOf = (s: Spot): number => Number((s.owed * 1_000_000n) / (s.pot + s.owed)) / 1_000_000;

function callOrFold(s: Spot, share: number): Move {
  if (s.legal.check) return CHECK;
  const closesBetting = s.owed >= BigInt(s.me.stack) || s.opponents.every((o) => o.allIn);
  return share >= priceOf(s) + (closesBetting ? 0 : CALL_MARGIN) ? CALL : FOLD;
}

function beforeFlop(s: Spot, hole: readonly [number, number], share: () => number): Move {
  const place = handPercentile(...hole);
  const actions = readActions(s.hand.actions ?? [], s.bigBlind);
  const raises = actions.filter((a) => a.raised).length;
  if (raises === 0) {
    const open = OPEN_RANGE[Math.min(s.opponents.length, OPEN_RANGE.length) - 1] as number;
    const limpers = BigInt(actions.filter((a) => a.kind === "call").length);
    // The big blind is already in for free, so it raises only its better hands.
    const wanted = s.legal.check ? open / 2 : open;
    const opened = place < wanted ? raiseTo(s, (s.bigBlind * 5n) / 2n + limpers * s.bigBlind) : null;
    return opened ?? callOrFold(s, share());
  }
  const again = raiseTo(s, BigInt(s.hand.betToMatch) * RERAISE_FACTOR);
  // A raise that is all-in, or big, plays for the whole stack: it takes the hands of one raise more.
  const committing = again !== null && (again.amount === BigInt(s.legal.raiseMax as string) || again.amount >= 2n * BIG_COMMITMENT_BB * s.bigBlind);
  const range = RERAISE_RANGE[Math.min(raises + (committing ? 1 : 0), RERAISE_RANGE.length) - 1] as number;
  return again !== null && place < range ? again : callOrFold(s, share());
}

function afterFlop(s: Spot, share: number, rng: () => number): Move {
  const fair = 1 / (s.opponents.length + 1);
  const edge = fair + (1 - fair) * (s.legal.check ? BET_EDGE : RAISE_EDGE);
  if (share >= edge) return potSized(s, VALUE_BET_PERCENT) ?? callOrFold(s, share);
  const mayBluff = s.legal.check && s.opponents.length === 1 && share < fair;
  if (mayBluff && rng() < BLUFF_ODDS) {
    const bluff = potSized(s, BLUFF_BET_PERCENT);
    // Never all its chips on a bluff.
    return bluff !== null && bluff.amount < BigInt(s.legal.raiseMax as string) ? bluff : CHECK;
  }
  return callOrFold(s, share);
}

/** The bot's move at its turn. Without its cards (they never arrived) it risks nothing: a check when free, else a fold. */
export function chooseMove(state: PublicTableState, seat: number, hole: readonly [number, number] | null, rng: () => number, trials = TRIALS): Move {
  const { hand } = state;
  const me = state.seats.find((s) => s.seat === seat);
  if (!hand?.turn || hand.turn.seat !== seat || me === undefined) throw new Error("it is not this seat's turn");
  const { legal } = hand.turn;
  if (hole === null) return legal.check ? CHECK : FOLD;

  const bigBlind = BigInt(state.rules.bigBlind);
  const opponents = state.seats.filter((s) => s.seat !== seat && s.inHand && !s.folded);
  const owed = BigInt(legal.call ?? "0");
  const reach = BigInt(me.committed) + owed;
  const pot = sum(state.seats.map((s) => least(BigInt(s.committed), reach)));
  const spot: Spot = { state, hand, me, opponents, bigBlind, owed, pot, legal };
  const reads = opponents.map((o) => readOpponent(o.seat, hand.actions ?? [], bigBlind));
  const share = (): number => equity(hole, hand.board, reads, rng, trials);
  return hand.board.length === 0 ? beforeFlop(spot, hole, share) : afterFlop(spot, share(), rng);
}
