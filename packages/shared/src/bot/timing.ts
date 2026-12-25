// How long a house bot takes to act, so that easy and hard spots are not paced alike. The bots stay labeled as bots.
// No measured distribution of human decision times was found: the shape and every figure here are rules of thumb.

export interface TurnInfo {
  /** 0 fold, 1 check, 2 call, 3 raise-to. */
  action: 0 | 1 | 2 | 3;
  /** 0 preflop, 1 flop, 2 turn, 3 river. */
  street: 0 | 1 | 2 | 3;
  /** How near the decision was: 0 obvious, 1 a coin flip. */
  closeness: number;
  /** The chips this move puts in, as a share of the bot's stack: 0..1. For a fold, what a call would have cost. */
  atRisk: number;
  /** The pot against the bot's stack, capped at 1. */
  potShare: number;
}

export const THINK_TIME_MIN_MS = 600;
export const THINK_TIME_MAX_MS = 12_000;

/** The median of an obvious preflop decision, by action. */
const BASE_MS = [1_400, 1_400, 1_700, 2_000] as const;
const STREET_FACTOR = [1, 1.1, 1.2, 1.3] as const;
const CLOSENESS_WEIGHT = 0.9;
const AT_RISK_WEIGHT = 0.35;
const POT_WEIGHT = 0.2;
/** The spread of the logarithm of the time: what skews it to the right. */
const SIGMA = 0.45;
/** The chance of a long pause: always, plus more for a close decision and for a big one. */
const PAUSE_CHANCE = 0.02;
const PAUSE_CHANCE_CLOSE = 0.03;
const PAUSE_CHANCE_BIG = 0.02;
/** A long pause multiplies the time by something in this range. */
const PAUSE_MIN_FACTOR = 2;
const PAUSE_MAX_FACTOR = 3.5;
const TEMPO_MIN = 0.8;
const TEMPO_MAX = 1.25;
/** Past these points the time bends toward the bound instead of being cut at it, which would heap turns on one value. */
const SOFT_MIN_MS = 900;
const SOFT_MAX_MS = 6_000;

const clamp = (value: number, min: number, max: number, otherwise = min): number =>
  Number.isNaN(value) ? otherwise : Math.min(max, Math.max(min, value));

function soften(ms: number): number {
  if (ms < SOFT_MIN_MS) {
    const room = SOFT_MIN_MS - THINK_TIME_MIN_MS;
    return THINK_TIME_MIN_MS + room * Math.exp((ms - SOFT_MIN_MS) / room);
  }
  if (ms > SOFT_MAX_MS) {
    const room = THINK_TIME_MAX_MS - SOFT_MAX_MS;
    return THINK_TIME_MAX_MS - room * Math.exp((SOFT_MAX_MS - ms) / room);
  }
  return ms;
}

/** Milliseconds. `rng` is uniform in [0, 1); a tempo of 1 is average, a higher one slower. */
export function thinkTime(turn: TurnInfo, rng: () => number, tempo = 1): number {
  const draw = (): number => clamp(rng(), 0, 1 - 1e-12);
  const closeness = clamp(turn.closeness, 0, 1);
  const atRisk = clamp(turn.atRisk, 0, 1);
  const potShare = clamp(turn.potShare, 0, 1);
  const median =
    BASE_MS[turn.action] *
    STREET_FACTOR[turn.street] *
    (1 + CLOSENESS_WEIGHT * closeness) *
    (1 + AT_RISK_WEIGHT * atRisk + POT_WEIGHT * potShare) *
    clamp(tempo, TEMPO_MIN, TEMPO_MAX, 1);
  // A standard normal from two uniform draws (Box-Muller).
  const normal = Math.sqrt(-2 * Math.log(1 - draw())) * Math.cos(2 * Math.PI * draw());
  let ms = median * Math.exp(SIGMA * normal);
  const pauseChance = PAUSE_CHANCE + PAUSE_CHANCE_CLOSE * closeness + PAUSE_CHANCE_BIG * Math.max(atRisk, potShare);
  if (draw() < pauseChance) ms *= PAUSE_MIN_FACTOR + (PAUSE_MAX_FACTOR - PAUSE_MIN_FACTOR) * draw();
  return Math.round(soften(ms));
}
