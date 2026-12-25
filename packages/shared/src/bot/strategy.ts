// How a house bot plays its cards. Pure: its own two cards, the public table state and a random source in, one move out.
// Before the flop it plays a hand chart by position (preflop.ts); after it, what it holds and its share of the pot,
// estimated by dealing out the unknown cards, against the price (postflop.ts). What opponents have done narrows the
// hands they are dealt in that estimate. Each bot has a personality (persona.ts).
import type { HandActionView, PublicTableState } from "../api/table.js";
import { rank7, rankOf, suitOf } from "../engine/rank7.js";
import { PERSONAS, type Persona } from "./personas.js";
import { afterFlop } from "./postflop.js";
import { beforeFlop } from "./preflop.js";
import { CHECK, FOLD, least, type Move, type Spot, type StreetAction } from "./spot.js";
import type { TurnInfo } from "./timing.js";

export type { Move } from "./spot.js";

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

const RANGE_LIMP = 0.8;
const RANGE_CALLED_RAISE = 0.5;
const RANGE_RAISED = 0.4;
const RANGE_RERAISED = 0.15;
const RANGE_BIG_COMMITMENT = 0.2;
/** This many big blinds in before the flop are a big commitment. */
const BIG_COMMITMENT_BB = 12n;
const MAX_STRENGTH = 4;

const sum = (values: readonly bigint[]): bigint => values.reduce((a, b) => a + b, 0n);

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

/**
 * The bot's move at its turn and how hard it was, for the wait before it. Without its cards (they never arrived) it
 * risks nothing: a check when free, else a fold.
 */
export function chooseTurn(
  state: PublicTableState,
  seat: number,
  hole: readonly [number, number] | null,
  rng: () => number,
  trials = TRIALS,
  persona: Persona = PERSONAS.tag,
): { move: Move; turn: TurnInfo } {
  const { hand } = state;
  const me = state.seats.find((s) => s.seat === seat);
  if (!hand?.turn || hand.turn.seat !== seat || me === undefined) throw new Error("it is not this seat's turn");
  const { legal } = hand.turn;

  const bigBlind = BigInt(state.rules.bigBlind);
  const opponents = state.seats.filter((s) => s.seat !== seat && s.inHand && !s.folded);
  const owed = BigInt(legal.call ?? "0");
  const reach = BigInt(me.committed) + owed;
  const pot = sum(state.seats.map((s) => least(BigInt(s.committed), reach)));
  const stack = BigInt(me.stack);
  const ofStack = (chips: bigint): number => (stack > 0n ? Math.min(1, Number((chips * 1_000_000n) / stack) / 1_000_000) : 1);
  const street = (hand.board.length === 0 ? 0 : hand.board.length - 2) as TurnInfo["street"];
  const turn = (move: Move, closeness: number): { move: Move; turn: TurnInfo } => {
    const paid = move.action === 3 ? move.amount - BigInt(me.streetBet) : move.action === 1 ? 0n : owed;
    return { move, turn: { action: move.action, street, closeness, atRisk: ofStack(paid), potShare: ofStack(pot) } };
  };
  if (hole === null) return turn(legal.check ? CHECK : FOLD, 0);

  const actions = readActions(hand.actions ?? [], bigBlind);
  const spot: Spot = { state, hand, me, opponents, actions, bigBlind, owed, pot, legal, persona, rng };
  const reads = opponents.map((o) => readOpponent(o.seat, hand.actions ?? [], bigBlind));
  const share = (): number => equity(hole, hand.board, reads, rng, trials);
  const { move, closeness } = street === 0 ? beforeFlop(spot, hole, share) : afterFlop(spot, hole, share());
  return turn(move, closeness);
}

/** The bot's move at its turn. */
export function chooseMove(
  state: PublicTableState,
  seat: number,
  hole: readonly [number, number] | null,
  rng: () => number,
  trials = TRIALS,
  persona: Persona = PERSONAS.tag,
): Move {
  return chooseTurn(state, seat, hole, rng, trials, persona).move;
}
