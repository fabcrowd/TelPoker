// The personalities of the house bots: plain numbers that the strategy reads. A bot's personality comes from its own
// address alone, so it keeps it across restarts. Every figure is a rule of thumb, tuned against server/test/bot/bands.ts.
import { createHash } from "node:crypto";

export type PersonaName = "nit" | "tag" | "lag" | "station";

export interface Persona {
  name: PersonaName;
  /** Share of starting hands raised first in, by position. */
  opens: { UTG: number; HJ: number; CO: number; BTN: number; SB: number };
  /** Looseness without a raise: the share of starting hands limped beyond those raised. */
  limp: number;
  /** Looseness facing a raise: the share of starting hands that call it, before position and price. */
  callRaise: number;
  /** Looseness after limping: the share that calls a raise. */
  limpCall: number;
  /** Share raised over one raise for value. */
  threeBet: number;
  /** Chance of a bluff raise over a small raise with a suited ace or suited connector. */
  bluffThreeBet: number;
  /** Share of its own opening hands folded to a raise over it. */
  foldTo3Bet: number;
  /** Share of starting hands that play for a whole stack. */
  stackOff: number;
  /** Chance of a continuation bet on the flop, and of a second one on the turn. */
  cbet: number;
  barrel: number;
  /** Chance of a bet with nothing when nobody has bet. */
  bluff: number;
  /** Chance of betting or raising a draw. */
  semiBluff: number;
  /** Chance of betting a hand of one pair for value, and of raising a strong one. */
  aggression: number;
  /** How much it calls down: 1 is average, more calls lighter. */
  callDown: number;
  /** Chance of checking a very strong hand. */
  slowPlay: number;
  /** Its favourite opening size in big blinds. */
  openBb: number;
  /** Its favourite bet sizes as fractions of the pot; a repeated one is chosen more often. */
  sizes: readonly number[];
  /** Thinking speed: 1 is average, higher is slower. */
  tempo: number;
}

export const PERSONAS: Record<PersonaName, Persona> = {
  nit: {
    name: "nit", opens: { UTG: 0.09, HJ: 0.12, CO: 0.16, BTN: 0.24, SB: 0.18 }, limp: 0.01, callRaise: 0.085, limpCall: 0.1,
    threeBet: 0.03, bluffThreeBet: 0.02, foldTo3Bet: 0.65, stackOff: 0.04, cbet: 0.54, barrel: 0.35, bluff: 0.08, semiBluff: 0.2,
    aggression: 0.4, callDown: 0.85, slowPlay: 0.1, openBb: 3, sizes: [0.5, 0.66, 0.66, 0.75], tempo: 1.1,
  },
  tag: {
    name: "tag", opens: { UTG: 0.165, HJ: 0.21, CO: 0.28, BTN: 0.41, SB: 0.36 }, limp: 0.01, callRaise: 0.11, limpCall: 0.12,
    threeBet: 0.06, bluffThreeBet: 0.14, foldTo3Bet: 0.57, stackOff: 0.055, cbet: 0.59, barrel: 0.36, bluff: 0.14, semiBluff: 0.35,
    aggression: 0.48, callDown: 0.95, slowPlay: 0.12, openBb: 2.5, sizes: [0.33, 0.5, 0.66, 0.66, 0.75], tempo: 1,
  },
  lag: {
    name: "lag", opens: { UTG: 0.25, HJ: 0.3, CO: 0.39, BTN: 0.54, SB: 0.45 }, limp: 0.02, callRaise: 0.17, limpCall: 0.25,
    threeBet: 0.07, bluffThreeBet: 0.3, foldTo3Bet: 0.52, stackOff: 0.065, cbet: 0.69, barrel: 0.39, bluff: 0.22, semiBluff: 0.5,
    aggression: 0.55, callDown: 1, slowPlay: 0.1, openBb: 2.75, sizes: [0.33, 0.66, 0.75, 0.75, 1], tempo: 0.9,
  },
  station: {
    name: "station", opens: { UTG: 0.155, HJ: 0.17, CO: 0.205, BTN: 0.265, SB: 0.23 }, limp: 0.235, callRaise: 0.27, limpCall: 0.34,
    threeBet: 0.022, bluffThreeBet: 0, foldTo3Bet: 0.22, stackOff: 0.09, cbet: 0.4, barrel: 0.2, bluff: 0.05, semiBluff: 0.08,
    aggression: 0.22, callDown: 3.3, slowPlay: 0.25, openBb: 3.25, sizes: [0.33, 0.33, 0.5, 0.5, 1], tempo: 1.05,
  },
};

const TYPES: readonly PersonaName[] = ["nit", "tag", "lag", "station"];
/** A bot's parameters differ from its type's by at most this share either way. */
const JITTER = 0.05;

/** The type and the small differences of one bot, from a hash of its address: the same address, the same personality. */
export function personaFor(address: string): Persona {
  const hash = createHash("sha256").update(address.toLowerCase()).digest();
  const base = PERSONAS[TYPES[(hash[0] as number) % TYPES.length] as PersonaName];
  let next = 1;
  const vary = (value: number): number => value * (1 + JITTER * ((hash[next++ % hash.length] as number) / 127.5 - 1));
  const { UTG, HJ, CO, BTN, SB } = base.opens;
  return {
    ...base,
    opens: { UTG: vary(UTG), HJ: vary(HJ), CO: vary(CO), BTN: vary(BTN), SB: vary(SB) },
    limp: vary(base.limp), callRaise: vary(base.callRaise), limpCall: vary(base.limpCall), threeBet: vary(base.threeBet),
    bluffThreeBet: vary(base.bluffThreeBet), foldTo3Bet: vary(base.foldTo3Bet), stackOff: vary(base.stackOff), cbet: vary(base.cbet),
    barrel: vary(base.barrel), bluff: vary(base.bluff), semiBluff: vary(base.semiBluff), aggression: vary(base.aggression),
    callDown: vary(base.callDown), slowPlay: vary(base.slowPlay), openBb: vary(base.openBb),
    tempo: Math.min(1.25, Math.max(0.8, vary(base.tempo) + ((hash[31] as number) / 255 - 0.5) * 0.2)),
  };
}
