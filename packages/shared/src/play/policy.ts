// Which button a player presses, as a pure function of what it can see. The caller turns a raise kind into an amount.
// Used by the browser test players (adiri) only: it does not look at the cards. The house bots play by server/src/bot/strategy.ts.

export type Plan = "foldPreflop" | "showdown" | "sidepot" | "timeoutFold" | "leave" | "random" | "calm";

export interface Legal {
  fold: boolean;
  check: boolean;
  call: boolean;
  raise: boolean;
}

export interface TurnCtx {
  plan: Plan;
  /** Board cards shown: 0 before the flop. */
  boardCount: number;
  legal: Legal;
  /** Sidepot plan: this player has the shortest stack of the hand. */
  isShort: boolean;
  /** Some seat is all in. */
  anyAllIn: boolean;
  /** Sidepot plan: a player has already raised over the all-in. */
  raisedOver: boolean;
  /** Timeout plan: the idle turn has already happened. */
  timeoutDone: boolean;
  /** Leave plan: this player asked to leave this hand. */
  isLeaver: boolean;
  /** Uniform in [0, 1) for the random plan. */
  roll: number;
}

export type Decision =
  | { kind: "fold" | "check" | "call" | "wait" }
  | { kind: "raise"; size: "allIn" | "min" | "small" };

const FOLD_ODDS = 0.12;
const RAISE_ODDS = 0.3;
/** The calm plan a human can play against: a fold now and then, a min-raise now and then, never an all-in. */
const CALM_FOLD_ODDS = 0.05;
const CALM_RAISE_ODDS = 0.12;

function passive(l: Legal): Decision {
  if (l.check) return { kind: "check" };
  if (l.call) return { kind: "call" };
  return { kind: "fold" };
}

function sidepot(c: TurnCtx): Decision {
  const { legal: l } = c;
  if (c.boardCount === 0 && c.isShort && !c.anyAllIn) {
    if (l.raise) return { kind: "raise", size: "allIn" };
    if (l.call) return { kind: "call" };
  }
  if (c.boardCount === 0 && !c.isShort && c.anyAllIn && !c.raisedOver && l.raise) return { kind: "raise", size: "min" };
  return passive(l);
}

export function decide(c: TurnCtx): Decision {
  const { legal: l } = c;
  switch (c.plan) {
    case "foldPreflop":
      return c.boardCount === 0 && l.fold && !l.check ? { kind: "fold" } : passive(l);
    case "sidepot":
      return sidepot(c);
    case "timeoutFold":
      return c.boardCount === 0 && !c.timeoutDone && l.call && !l.check ? { kind: "wait" } : passive(l);
    case "leave":
      return c.isLeaver && l.fold ? { kind: "fold" } : passive(l);
    case "random":
      if (c.roll < FOLD_ODDS && l.fold && !l.check) return { kind: "fold" };
      if (c.roll < RAISE_ODDS && l.raise) return { kind: "raise", size: "small" };
      return passive(l);
    case "calm":
      if (c.roll < CALM_FOLD_ODDS && l.fold && !l.check) return { kind: "fold" };
      if (c.roll < CALM_RAISE_ODDS && c.roll >= CALM_FOLD_ODDS && l.raise) return { kind: "raise", size: "min" };
      return passive(l);
    case "showdown":
      return passive(l);
  }
}

/** Seeded generator so a run's random hands can be reproduced from the seed in its results. */
export function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
