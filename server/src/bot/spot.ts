// What a house bot sees at its turn, and the moves it can make of it: shared by the play before and after the flop.
import type { HandActionView, PublicHandView, PublicSeatView, PublicTableState } from "@telcoinpoker/shared";
import type { Persona } from "./persona.js";

export interface Move {
  /** 0 fold, 1 check, 2 call, 3 raise-to. */
  action: 0 | 1 | 2 | 3;
  amount: bigint;
}

/** A move and how near the decision to make it was: 0 obvious, 1 a coin flip. */
export interface Choice {
  move: Move;
  closeness: number;
}

export interface StreetAction extends HandActionView {
  /** It set a higher price for the others, whatever its label: an all-in may be a call. */
  raised: boolean;
  /** It put in at least as much as the pot held before it. */
  potSize: boolean;
}

export interface Spot {
  state: PublicTableState;
  hand: PublicHandView;
  me: PublicSeatView;
  opponents: PublicSeatView[];
  /** The hand's actions so far, in order. */
  actions: StreetAction[];
  bigBlind: bigint;
  /** What a call costs; 0 when a check is free. */
  owed: bigint;
  /** The chips the bot can win with a call, without what others bet beyond its stack. */
  pot: bigint;
  legal: NonNullable<PublicHandView["turn"]>["legal"];
  persona: Persona;
  rng: () => number;
}

/** A raise that would commit this percentage of what the bot has left is made all-in. */
const COMMIT_PERCENT = 70n;
/** Pots in big blinds from which a player counts in whole big blinds, and in fives of them. */
const BB_POT = 15n;
const FIVE_BB_POT = 60n;

export const FOLD: Move = { action: 0, amount: 0n };
export const CHECK: Move = { action: 1, amount: 0n };
export const CALL: Move = { action: 2, amount: 0n };

export const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

export const chance = (s: Spot, p: number): boolean => s.rng() < p;

export const choice = (move: Move, closeness = 0): Choice => ({ move, closeness: Math.min(1, Math.max(0, closeness)) });

/** 1 on the line, 0 at `width` from it or farther. */
export const near = (value: number, line: number, width: number): number => Math.max(0, 1 - Math.abs(value - line) / width);

/** How open a decision was that goes one way with probability `p`. */
export const toss = (p: number): number => 4 * Math.min(1, Math.max(0, p)) * (1 - Math.min(1, Math.max(0, p)));

/** The share of the final pot the bot pays with a call: what it must win on average to break even. */
export const priceOf = (s: Spot): number => Number((s.owed * 1_000_000n) / (s.pot + s.owed)) / 1_000_000;

/** The step a player would count in: the small blind in a small pot, coarser in a larger one. */
function unitOf(s: Spot): bigint {
  if (s.pot >= FIVE_BB_POT * s.bigBlind) return 5n * s.bigBlind;
  return s.pot >= BB_POT * s.bigBlind ? s.bigBlind : BigInt(s.state.rules.smallBlind);
}

/** A raise to about `target`, on a round amount and inside the legal bounds; null when raising is not allowed or nobody is left to answer it. */
export function raiseTo(s: Spot, target: bigint): Move | null {
  const { raiseMin, raiseMax } = s.legal;
  if (raiseMin === null || raiseMax === null || s.opponents.every((o) => o.allIn)) return null;
  const min = BigInt(raiseMin);
  const max = BigInt(raiseMax);
  const unit = unitOf(s);
  let to = target + unit / 2n;
  to -= to % unit;
  if (to < min) to = min;
  const street = BigInt(s.me.streetBet);
  if ((to - street) * 100n >= (max - street) * COMMIT_PERCENT) to = max;
  return { action: 3, amount: least(to, max) };
}

/** A check when free; else a call if the share of the pot pays for it. */
export function byPrice(s: Spot, share: number, margin = 0): Choice {
  if (s.legal.check) return choice(CHECK);
  const line = priceOf(s) + margin;
  return choice(share >= line ? CALL : FOLD, near(share, line, 0.15));
}
