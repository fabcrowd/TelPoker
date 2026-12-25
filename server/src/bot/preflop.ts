// Play before the flop: opening by position, limping, isolating, raising again and folding to it, per personality.
import { rankOf, suitOf } from "@telcoinpoker/shared";
import { CALL, CHECK, FOLD, byPrice, chance, choice, near, priceOf, raiseTo, type Choice, type Spot } from "./spot.js";

type Position = "UTG" | "HJ" | "CO" | "BTN" | "SB" | "BB";

/** How much wider than at six seats a short table plays, by players dealt in (two, three, four). */
const SHORT_WIDEN = [1.3, 1.15, 1.05] as const;
/** Stacks under this many big blinds play for all of it with more hands. */
const SHORT_STACK_BB = 15n;
/** A raise to this many big blinds, or a call of this part of the stack, plays for the whole stack. */
const COMMITTING_BB = 25n;
/** The best hands, which always raise again. */
const PREMIUM = 0.012;
/** A call for this share of the final pot or less is cheap: the estimate against the price decides, not the chart. */
const CHEAP_PRICE = 0.2;

const ACE = 12;

/**
 * A score that orders starting hands better than Chen's: high cards, pairs, suits and closeness, with nothing tied
 * that a player would tell apart.
 */
function score(a: number, b: number): number {
  const high = Math.max(rankOf(a), rankOf(b));
  const low = Math.min(rankOf(a), rankOf(b));
  if (high === low) return 22 + high * 3.3;
  const gap = high - low - 1;
  return high * 2 + low * 1.1 + (suitOf(a) === suitOf(b) ? 3.5 : 0) - Math.min(gap, 4) * 0.9 + (high === ACE ? 3 : 0);
}

/** Share of all starting hands with a better score: 0 is the best. */
const SHARES = ((): ReadonlyMap<number, number> => {
  const counts = new Map<number, number>();
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) counts.set(score(a, b), (counts.get(score(a, b)) ?? 0) + 1);
  const shares = new Map<number, number>();
  let better = 0;
  for (const [points, count] of [...counts].sort((x, y) => y[0] - x[0])) {
    shares.set(points, better / 1326);
    better += count;
  }
  return shares;
})();

/** Suited aces with a low card and suited connectors: the usual hands to bluff a raise with. */
function bluffHand(a: number, b: number): boolean {
  if (suitOf(a) !== suitOf(b)) return false;
  const high = Math.max(rankOf(a), rankOf(b));
  const low = Math.min(rankOf(a), rankOf(b));
  return (high === ACE && low <= 3) || (high - low === 1 && high >= 3 && high <= 8);
}

/** Where the bot sits, from the button and the seats dealt in. A short table drops the early positions first. */
function positionOf(s: Spot): { position: Position; players: number } {
  const seats = s.state.seats.filter((x) => x.inHand).map((x) => x.seat).sort((a, b) => a - b);
  const players = seats.length;
  const button = Math.max(0, seats.indexOf(s.hand.buttonSeat ?? -1));
  const offset = (seats.indexOf(s.me.seat) - button + players) % players;
  if (offset === 0) return { position: "BTN", players };
  if (players === 2) return { position: "BB", players };
  if (offset === 1) return { position: "SB", players };
  if (offset === 2) return { position: "BB", players };
  const early = (["UTG", "HJ", "CO"] as const)[Math.min(2, offset - 3 + Math.max(0, 6 - players))] as Position;
  return { position: early, players };
}

/** The chart's move; but it does not give up a cheap call that its share of the pot pays for (a short all-in, a short stack). */
export function beforeFlop(s: Spot, hole: readonly [number, number], share: () => number): Choice {
  const chosen = byChart(s, hole, share);
  if (chosen.move !== FOLD || priceOf(s) > CHEAP_PRICE || !s.actions.some((a) => a.street === 0 && a.seq >= 0 && a.raised)) return chosen;
  const priced = byPrice(s, share(), 0.04);
  return priced.move === CALL ? priced : chosen;
}

function byChart(s: Spot, hole: readonly [number, number], share: () => number): Choice {
  const p = s.persona;
  const { position, players } = positionOf(s);
  const place = SHARES.get(score(...hole)) as number;
  // A player does not draw the line at quite the same hand every time.
  const r = place * (0.9 + 0.2 * s.rng());
  const preflop = s.actions.filter((a) => a.street === 0 && a.seq >= 0);
  const raises = preflop.filter((a) => a.raised);
  const limpers = preflop.filter((a) => !a.raised && (a.kind === "call" || a.kind === "allIn")).length;
  const widen = players <= 4 ? (SHORT_WIDEN[Math.max(0, players - 2)] as number) : 1;
  const openRange = Math.min(0.9, (position === "BB" ? p.opens.CO : p.opens[position]) * widen);
  const bb = Number(s.bigBlind);
  const amount = (bigBlinds: number): bigint => BigInt(Math.round(bigBlinds * bb));
  const fallback = (): Choice => byPrice(s, share(), 0.04);

  if (raises.length === 0) {
    const sizeBb = Math.min(4, Math.max(2.5, p.openBb + (s.rng() - 0.5))) + limpers;
    // Opens are round: whole and half big blinds.
    const open = (): Choice | null => {
      const move = raiseTo(s, amount(Math.round(sizeBb * 2) / 2));
      return move === null ? null : choice(move, near(r, openRange, 0.07));
    };
    // The big blind is already in for free, so it raises only its better hands.
    if (s.legal.check) return (r < openRange * 0.35 ? open() : null) ?? choice(CHECK);
    const raiseRange = limpers > 0 ? openRange * 0.75 : openRange;
    if (r < raiseRange) return open() ?? fallback();
    const limpRange = openRange + (p.limp + (limpers > 0 || position === "SB" ? p.limp * 0.5 : 0)) * widen;
    if (r < limpRange) return choice(CALL, near(r, limpRange, 0.07));
    return choice(FOLD, near(r, limpRange, 0.07));
  }

  const to = BigInt(s.hand.betToMatch);
  const stack = BigInt(s.me.stack);
  const short = stack + BigInt(s.me.streetBet) <= SHORT_STACK_BB * s.bigBlind;
  const committing = to >= COMMITTING_BB * s.bigBlind || s.owed * 10n >= stack * 3n;
  const reraise = (factor: number): Move3 => raiseTo(s, BigInt(Math.round(Number(to) * factor)));
  if (committing) {
    const range = p.stackOff * (short ? 2.5 : 1) * widen;
    const close = near(place, range, 0.05);
    if (place < PREMIUM) {
      const move = reraise(2.5);
      return choice(move ?? (s.legal.check ? CHECK : CALL));
    }
    if (place >= range) return choice(FOLD, close);
    const move = short ? reraise(2.5) : null;
    if (move !== null) return choice(move, close);
    return s.legal.check ? choice(CHECK) : byPrice(s, share());
  }

  // In position against the raiser: the button, or the seat just before it.
  const inPosition = position === "BTN" || position === "CO";
  const factor = (inPosition ? 3 : 3.8) * (0.9 + 0.2 * s.rng());
  const mine = preflop.filter((a) => a.seat === s.me.seat);

  if (raises.length === 1) {
    const late = position === "UTG" || position === "HJ" ? 0.75 : 1;
    const value = Math.max(PREMIUM, p.threeBet * late * widen);
    const bluff = to <= 5n * s.bigBlind && bluffHand(...hole) && chance(s, p.bluffThreeBet);
    if (place < PREMIUM || r < value || bluff) {
      const move = reraise(factor);
      if (move !== null) return choice(move, bluff ? 0.7 : near(r, value, 0.04));
    }
    const toBb = Number(to) / bb;
    // A bigger raise is called with fewer hands; the blinds have chips in already and call with more.
    const price = Math.min(1.25, Math.max(0.3, 3 / toBb));
    const seatFactor = position === "BB" ? 1.9 : position === "SB" ? 0.85 : 1;
    const limped = mine.length > 0;
    const range = Math.min(0.92, (limped ? p.limpCall + p.opens.CO : p.threeBet + p.callRaise * seatFactor) * price * widen * (players === 2 ? 1.4 : 1));
    if (s.legal.check) return choice(CHECK);
    return choice(r < range ? CALL : FOLD, near(r, range, 0.07));
  }

  const opened = (raises[0] as { seat: number }).seat === s.me.seat;
  const made = mine.some((a) => a.raised);
  const range = opened ? Math.max(PREMIUM * 2, openRange * (1 - p.foldTo3Bet)) : made ? p.stackOff : PREMIUM * 2;
  if (place < PREMIUM * 1.5) {
    const move = reraise(2.4);
    if (move !== null) return choice(move, 0.1);
  }
  if (s.legal.check) return choice(CHECK);
  return choice(r < range ? CALL : FOLD, near(r, range, 0.06));
}

type Move3 = ReturnType<typeof raiseTo>;
