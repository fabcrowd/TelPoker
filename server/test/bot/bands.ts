// The pass or fail bands of the house bots' statistics. Written before the strategy was tuned: the play is made to fit
// them, and a band moves only with a reason written beside it.
//
// EVERY REFERENCE FIGURE HERE IS A RULE OF THUMB taught by poker sites and books, not measured data. They were found by
// a web search on 2026-12-25. The bands are a little wider than the figures.
//   [types]  VPIP / PFR by player type at 6-max: nit 13/9 to 15/5, tight-aggressive 17/13 to 24/20, loose-aggressive
//            29/24 to 30/28, calling station 38/5 to 40/10. Miller, Mehta and Flynn as quoted by Card Player
//            (https://www.cardplayer.com/?p=1036052); PokerStrategy (https://www.pokerstrategy.com/strategy/1783).
//   [pool]   Micro stakes: 3-bet under 4% for the pool and 5 to 8% for regulars, fold to 3-bet 50 to 65% (a station
//            12 to 20%), aggression factor 1 to 3.5, flop continuation bet 50 to 70%, turn 40 to 50%, fold to a
//            continuation bet 42 to 64% (a station 15%), went to showdown 22 to 32% (a station above 32), won at
//            showdown 46 to 56%. https://www.deucescracked.com/poker/strategy/hud-stats and
//            https://www.blackrain79.com/2017/10/what-are-the-best-poker-hud-stats.html
//   [opens]  Opening by seat at 6-max: UTG 15 to 18, HJ 18 to 23, CO 25 to 31, BTN 35 to 46, SB 30 to 45.
//            https://www.pokerskill.com/charts/opening-ranges/
//   [short]  Fewer players, looser: about 35/26 with four, 50/38 with three (PokerStrategy, fixed-limit figures).
//   [sizes]  Open 2.5 to 4 big blinds plus one per limper, 3-bet about three times the open in position and four out
//            of position. https://www.blackrain79.com/2019/10/how-much-should-you-raise-preflop.html

export type Band = readonly [min: number, max: number];

export const PERSONA_NAMES = ["nit", "tag", "lag", "station"] as const;
export type PersonaName = (typeof PERSONA_NAMES)[number];

/** Measured at six seats with bots only. Percentages, except the aggression factor, which is (bets + raises) / calls. */
export interface PersonaBands {
  vpip: Band;
  pfr: Band;
  threeBet: Band;
  foldTo3Bet: Band;
  limp: Band;
  aggression: Band;
  cbet: Band;
  turnCbet: Band;
  foldToCbet: Band;
  wtsd: Band;
  wsd: Band;
}

export const BANDS: Readonly<Record<PersonaName, PersonaBands>> = {
  nit: {
    vpip: [10, 19], pfr: [5, 14], threeBet: [1, 6], foldTo3Bet: [50, 80], limp: [0, 10], aggression: [1, 3.5],
    cbet: [40, 70], turnCbet: [28, 65], foldToCbet: [42, 70], wtsd: [20, 36], wsd: [46, 66],
  },
  tag: {
    vpip: [17, 26], pfr: [13, 21], threeBet: [4, 10], foldTo3Bet: [45, 70], limp: [0, 6], aggression: [1.5, 4],
    cbet: [48, 75], turnCbet: [32, 65], foldToCbet: [40, 66], wtsd: [21, 35], wsd: [44, 60],
  },
  lag: {
    vpip: [27, 36], pfr: [20, 30], threeBet: [6, 12], foldTo3Bet: [40, 65], limp: [0, 8], aggression: [1.8, 4.5],
    cbet: [55, 80], turnCbet: [35, 68], foldToCbet: [35, 62], wtsd: [21, 36], wsd: [42, 58],
  },
  station: {
    vpip: [34, 46], pfr: [4, 13], threeBet: [0.5, 5], foldTo3Bet: [10, 35], limp: [18, 60], aggression: [0.3, 1.4],
    cbet: [25, 58], turnCbet: [15, 55], foldToCbet: [10, 35], wtsd: [32, 50], wsd: [35, 53],
  },
};

/** First-in raises by seat [opens], for the tight-aggressive regular, widened. */
export const TAG_OPENS: Readonly<Record<"UTG" | "HJ" | "CO" | "BTN" | "SB", Band>> = {
  UTG: [12, 21],
  HJ: [15, 27],
  CO: [21, 35],
  BTN: [31, 50],
  SB: [26, 50],
};

/** The tight-aggressive regular at short tables [short], widened for no-limit. VPIP only. */
export const TAG_SHORT_VPIP: Readonly<Record<4 | 3, Band>> = { 4: [23, 45], 3: [30, 62] };

/** Postflop bets as a fraction of the pot: the 10th and 90th percentiles must stay inside, and the sizes must vary. */
export const BET_OF_POT: Band = [0.2, 1.3];
export const MIN_DISTINCT_BET_SIZES = 15;
/** The median first raise before the flop, in big blinds, and the median 3-bet as a multiple of it [sizes]. */
export const OPEN_BB: Band = [2.4, 4.5];
export const THREE_BET_TIMES: Band = [2.5, 4.5];

/**
 * Added after the second review, not from the reference figures: what a raise after the flop adds over the price, as a
 * fraction of the pot after the call (a player raises to two to four times a bet), and how many sizes must turn up.
 */
export const RAISE_OF_POT: Band = [0.2, 1.75];
export const MIN_DISTINCT_RAISE_SIZES = 6;
export const MIN_DISTINCT_PREFLOP_SIZES = 3;

/**
 * Card use, also a rule of its own: the points by which a type plays (vpip) and raises (pfr) its strong starting hands
 * more often than its weak ones. A calling station plays many weak hands and raises few strong ones, so it is held to less.
 */
export const CARD_USE: Readonly<Record<PersonaName, { vpip: number; pfr: number }>> = {
  nit: { vpip: 40, pfr: 30 },
  tag: { vpip: 50, pfr: 40 },
  lag: { vpip: 40, pfr: 40 },
  station: { vpip: 30, pfr: 15 },
};

/** No bot may lose more than this to the baseline policy, which never looks at its cards. */
export const WORST_VS_BASELINE_BB_PER_100 = -10;

/** Fewer chances than this and a percentage is noise: the run must be long enough to give at least these. */
export const MIN_CHANCES = 100;
