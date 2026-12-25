// Play after the flop: what the bot holds (made hand and draws) decides, with its share of the pot and the price,
// whether it bets, continues, gives up, raises or traps.
import { rank7, rankOf, suitOf } from "@telcoinpoker/shared";
import { CALL, CHECK, FOLD, byPrice, chance, choice, near, priceOf, raiseTo, toss, type Choice, type Move, type Spot } from "./spot.js";

/** What the bot's two cards make of the board. */
const AIR = 0;
const HIGH = 1;
const WEAK = 2;
const MEDIUM = 3;
const STRONG = 4;
const MONSTER = 5;

/** The chance of going on against a bet of two thirds of the pot, by what it holds: flop, turn, river. */
const CONTINUE: readonly (readonly [number, number, number])[] = [
  [0.04, 0.01, 0],
  [0.23, 0.04, 0.01],
  [0.49, 0.13, 0.06],
  [0.83, 0.38, 0.24],
  [0.98, 0.79, 0.58],
  [1, 1, 1],
];

const TEN = 8;
const ACE = 12;
/** An estimate of the pot's share this far under a fair one means a strong-looking hand is beaten too often to bet. */
const BEATEN = 0.6;

/** A straight or flush is a monster when at most this share of the unseen pairs beats it now, strong up to the second. */
const NEAR_NUTS = 0.05;
const GOOD_MADE = 0.15;
/** A river call whose estimated share is this far over the price is never given up. */
const CLEAR_EDGE = 0.25;
const STRAIGHT = 4;
const FLUSH = 5;

/** Of all the pairs an opponent could hold, how many beat the bot's hand on this board, and how many tie it. */
function against(hole: readonly [number, number], board: readonly number[]): { beats: number; ties: number } {
  const known = new Set([...hole, ...board]);
  const mine = rank7([...hole, ...board]);
  let beats = 0;
  let ties = 0;
  let pairs = 0;
  for (let a = 0; a < 52; a++) {
    if (known.has(a)) continue;
    for (let b = a + 1; b < 52; b++) {
      if (known.has(b)) continue;
      const theirs = rank7([a, b, ...board]);
      pairs += 1;
      if (theirs > mine) beats += 1;
      else if (theirs === mine) ties += 1;
    }
  }
  return { beats: beats / pairs, ties: ties / pairs };
}

const straightMask = (ranks: number): boolean => {
  for (let top = 12; top >= 4; top--) if (((ranks >> (top - 4)) & 31) === 31) return true;
  return (ranks & 0x100f) === 0x100f;
};

/** Flush and open-ended draws are 2, a gutshot is 1; only with a card of the bot's own in them. */
function drawOf(hole: readonly [number, number], board: readonly number[]): 0 | 1 | 2 {
  if (board.length >= 5) return 0;
  const all = [...hole, ...board];
  if (hole.some((c) => all.filter((x) => suitOf(x) === suitOf(c)).length === 4)) return 2;
  const mask = (cards: readonly number[]): number => cards.reduce((m, c) => m | (1 << rankOf(c)), 0);
  const mine = mask(all);
  if (straightMask(mine)) return 0;
  const shared = mask(board);
  let outs = 0;
  for (let r = 0; r <= ACE; r++) if (straightMask(mine | (1 << r)) && !straightMask(shared | (1 << r))) outs += 1;
  return outs >= 2 ? 2 : outs === 1 ? 1 : 0;
}

function madeOf(hole: readonly [number, number], board: readonly number[]): number {
  const category = rank7([...hole, ...board]) >>> 20;
  const onBoard = board.map(rankOf);
  const [a, b] = [rankOf(hole[0]), rankOf(hole[1])];
  const top = Math.max(...onBoard);
  const distinct = [...new Set(onBoard)].sort((x, y) => y - x);
  const boardPaired = distinct.length < board.length;
  const count = (r: number): number => onBoard.filter((x) => x === r).length;
  // Straights and better count when the board does not make them alone.
  if (category >= 4 && !(board.length === 5 && rank7(board) === rank7([...hole, ...board]))) {
    // A straight or a flush is only as good as what can still beat it on this board.
    if (category !== STRAIGHT && category !== FLUSH) return MONSTER;
    const { beats } = against(hole, board);
    return beats <= NEAR_NUTS ? MONSTER : beats <= GOOD_MADE ? STRONG : MEDIUM;
  }
  if (a === b) {
    if (count(a) > 0) return MONSTER;
    if (a > top) return STRONG;
    return a > (distinct[1] ?? -1) ? MEDIUM : WEAK;
  }
  if (count(a) >= 2 || count(b) >= 2) return MONSTER;
  if (count(a) > 0 && count(b) > 0 && !boardPaired) return MONSTER;
  const paired = count(a) > 0 ? a : count(b) > 0 ? b : null;
  if (paired !== null) {
    const kicker = paired === a ? b : a;
    if (paired === top) return kicker >= TEN ? STRONG : MEDIUM;
    return paired === distinct[1] ? MEDIUM : WEAK;
  }
  return Math.max(a, b) === ACE || Math.min(a, b) > top ? HIGH : AIR;
}

export function afterFlop(s: Spot, hole: readonly [number, number], share: number): Choice {
  const p = s.persona;
  const { board } = s.hand;
  const street = (board.length - 3) as 0 | 1 | 2;
  const made = madeOf(hole, board);
  const draw = drawOf(hole, board);
  const fair = 1 / (s.opponents.length + 1);
  const beaten = share < fair * BEATEN;
  const pot = Number(s.pot + s.owed);
  const sized = (scale = 1): Move | null => {
    const fraction = (p.sizes[Math.floor(s.rng() * p.sizes.length)] as number) * scale * (0.9 + 0.2 * s.rng());
    return raiseTo(s, BigInt(s.hand.betToMatch) + BigInt(Math.round(pot * fraction)));
  };
  /** A bet with chance `q`, else a check; never all its chips on a bluff. */
  const bet = (q: number, bluff = false): Choice => {
    if (chance(s, q)) {
      const move = sized();
      if (move !== null && !(bluff && move.amount >= BigInt(s.legal.raiseMax as string))) return choice(move, toss(q));
    }
    return choice(CHECK, toss(q));
  };

  if (s.legal.check) {
    const raiser = [...s.actions].reverse().find((a) => a.street === 0 && a.raised)?.seat;
    const extra = s.opponents.length - 1;
    const crowd = 0.75 ** extra;
    if (raiser === s.me.seat) {
      // The bettor of the last street carries on; one who checked it gave up unless its hand improved.
      const carried = street === 0 || s.actions.some((a) => a.street === street && a.seat === s.me.seat && a.raised);
      if (carried && street < 2) {
        const base = street === 0 ? p.cbet : p.barrel;
        if (made === MONSTER) return bet(1 - p.slowPlay);
        if (made === STRONG || draw === 2) return bet(beaten ? base * 0.5 : Math.min(0.95, base + 0.3));
        if (made === MEDIUM) return bet(base * 0.7 * crowd);
        return bet(base * 1.05 * crowd, true);
      }
    } else if (raiser !== undefined && street === 0) {
      // Out of position to the raiser it checks to them, as players do, and seldom leads.
      const acted = s.actions.some((a) => a.street === 1 && a.seat === raiser);
      if (!acted && s.opponents.some((o) => o.seat === raiser && !o.allIn)) return bet(p.bluff * 0.3, true);
    }
    if (made === MONSTER) return bet(1 - p.slowPlay);
    if (made === STRONG) return bet(beaten ? 0.2 : Math.min(0.95, p.aggression + 0.25));
    if (made === MEDIUM) return bet(beaten ? 0 : p.aggression * 0.4 * crowd);
    if (draw === 2) return bet(p.semiBluff, true);
    return bet(p.bluff * (street === 2 ? 1.2 : 1) * crowd * (made === WEAK ? 0.5 : 1), true);
  }

  const price = priceOf(s);
  const stack = BigInt(s.me.stack);
  // A hand that cannot lose is never given up: on the river by counting every pair against it, earlier by the estimate.
  const rivals = street === 2 ? against(hole, board) : null;
  if (rivals === null ? share >= 1 : rivals.beats === 0) {
    const move = rivals === null || rivals.ties === 0 ? sized() : null;
    return choice(move ?? CALL, 0.1);
  }
  const closes = s.owed >= stack || s.opponents.every((o) => o.allIn);
  // For a whole stack only the estimate against the price counts.
  if (closes || s.owed * 2n >= stack) {
    const call = byPrice(s, share, made >= STRONG ? 0 : 0.04);
    if (call.move !== CALL || made < MONSTER) return call;
    const move = closes ? null : sized();
    return move === null ? call : choice(move);
  }

  if (made === MONSTER && !beaten) {
    // Heads-up it raises; with more players behind it sometimes only calls, to keep them in.
    if (s.opponents.length > 1 && chance(s, p.slowPlay * 2)) return choice(CALL, 0.3);
    const move = sized(1.2);
    return choice(move ?? CALL, 0.1);
  }
  if (made === STRONG && !beaten && chance(s, p.aggression * p.aggression * 0.25)) {
    const move = sized();
    if (move !== null) return choice(move, 0.6);
  }
  const fraction = Number(s.owed) / Math.max(1, Number(s.pot - s.owed));
  if (draw === 2 && chance(s, p.semiBluff * 0.3)) {
    const move = sized();
    if (move !== null && move.amount < BigInt(s.legal.raiseMax as string)) return choice(move, 0.6);
  }
  if (draw > 0) {
    // Cards still to come are worth a little more than the estimate when the draw hits.
    const odds = (draw === 2 ? 0.18 + (street === 0 ? 0.15 : 0) : 0.09 + (street === 0 ? 0.06 : 0)) * p.callDown;
    if (odds >= price) return choice(CALL, near(odds, price, 0.15));
  }
  // A small bet is called more, a big one less.
  const size = Math.min(1.5, Math.max(0.4, 1.4 - 0.6 * fraction));
  const base = (CONTINUE[made] as readonly number[])[street] as number;
  // A looser player also calls with nothing, but not against a big bet.
  const light = made <= HIGH && fraction <= 0.75 ? Math.max(0, p.callDown - 1) * (street === 2 ? 0.08 : 0.22) : 0;
  const crowd = s.opponents.length > 1 ? 0.85 : 1;
  let q = made <= HIGH && fraction > 0.8 ? 0 : Math.min(1, base * p.callDown * size * crowd + light);
  if (beaten && made < MONSTER) q *= 0.7;
  // A straight or flush that others can beat gives up to a raise over a bet unless the price pays for it.
  const category = rank7([...hole, ...board]) >>> 20;
  const reraised = s.actions.filter((a) => a.street === street + 1 && a.raised).length >= 2;
  if ((category === STRAIGHT || category === FLUSH) && made <= MEDIUM && reraised && share < price + 0.04) q = 0;
  if (street === 2 && share >= price + CLEAR_EDGE) q = 1;
  return choice(chance(s, q) ? CALL : FOLD, toss(q));
}
