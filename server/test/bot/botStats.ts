// Plays many hands of the house bots on the real engine and measures how each plays, by the definitions of the
// tracker programs (PokerTracker, Holdem Manager). Seeded, so a run repeats exactly.
import { LAST_STREET, decide, legalActions, mulberry, rank7, settle, type PublicTableState } from "@telcoinpoker/shared";
import { PERSONAS, type Persona } from "../../src/bot/persona";
import { chooseTurn, handPercentile, type Move } from "../../src/bot/strategy";
import { thinkTime } from "../../src/bot/timing";
import { BB, Table, call, check, fold, raise } from "./handTable";
import { chooseMove as oldChooseMove } from "./oldStrategy";

/** One seat's way of playing. `thinkMs` is measured for bots only. */
export interface Contender {
  name: string;
  isBot: boolean;
  act(view: PublicTableState, seat: number, hole: readonly [number, number], rng: () => number): { move: Move; thinkMs: number; info?: unknown };
}

/** Monte Carlo samples of the bots' estimate: fewer than in play, so that the run stays quick. Play uses 500. */
export const TRIALS = Number(process.env.BOT_STATS_TRIALS ?? 100);
/** The hand fee of the real tables: one chip from every seat dealt in (table 1: blinds 50 and 100 chips). */
export const HAND_FEE = 1n;
/** Starting hands in the best this share are strong, those outside the second are weak (by Chen's score). */
const STRONG_SHARE = 0.15;
const WEAK_SHARE = 0.6;

/** The wait of the bots at commit 9d5ec74: 1 to 3 s, whatever the decision. */
const uniformWait = (rng: () => number): number => 1_000 + rng() * 2_000;

/**
 * The one place that says how a house bot acts, as server/src/bot/bot.ts is to do it: the personality's strategy,
 * then the personality's wait for that turn.
 */
export function botContender(name: string, persona: Persona): Contender {
  return {
    name,
    isBot: true,
    act: (view, seat, hole, rng) => {
      const { move, turn } = chooseTurn(view, seat, hole, rng, TRIALS, persona);
      return { move, thinkMs: thinkTime(turn, rng, persona.tempo), info: turn };
    },
  };
}

/** The bots as they were at commit 9d5ec74, from the frozen copy of their strategy. Never changes. */
function beforeContender(name: string): Contender {
  return {
    name,
    isBot: true,
    act: (view, seat, hole, rng) => ({ move: oldChooseMove(view, seat, hole, rng, TRIALS), thinkMs: uniformWait(rng) }),
  };
}

/** BOT_STATS_BEFORE=1 measures the bots as they were before the strategy was rewritten. */
const BEFORE = process.env.BOT_STATS_BEFORE === "1";

/** The six bot seats of the measured table: the four types, and a second tight-aggressive and loose-aggressive one. */
const SEATED: readonly (readonly [string, keyof typeof PERSONAS])[] = [
  ["nit", "nit"],
  ["tag", "tag"],
  ["lag", "lag"],
  ["station", "station"],
  ["tag2", "tag"],
  ["lag2", "lag"],
];

export const HOUSE_BOTS: readonly Contender[] = SEATED.map(([name, type]) => (BEFORE ? beforeContender(name) : botContender(name, PERSONAS[type])));

/** Not a bot: the repo's "calm" policy, which never looks at its cards. */
export const BASELINE: Contender = {
  name: "baseline",
  isBot: false,
  act: (view, _seat, _hole, rng) => {
    const legal = view.hand?.turn?.legal;
    if (!legal) throw new Error("no turn");
    const d = decide({
      plan: "calm", boardCount: view.hand?.board.length ?? 0, legal: { fold: legal.fold, check: legal.check, call: legal.call !== null, raise: legal.raiseMin !== null },
      isShort: false, anyAllIn: false, raisedOver: false, timeoutDone: false, isLeaver: false, roll: rng(),
    });
    const move = d.kind === "raise" ? raise(BigInt(legal.raiseMin as string)) : d.kind === "check" ? check : d.kind === "call" ? call : fold;
    return { move, thinkMs: 0 };
  },
};

/** A table of `players` seats: the baseline, if any, and bots in the other seats, who take turns sitting. */
export interface Mix {
  players: number;
  bots: readonly Contender[];
  baseline?: Contender;
}

/** `k` times it happened in `n` chances. */
export interface Ratio {
  k: number;
  n: number;
}

const POSITIONS = ["UTG", "HJ", "CO", "BTN", "SB", "BB"] as const;
export type Position = (typeof POSITIONS)[number];
const THINK_KINDS = ["fold", "check", "call", "raise", "preflop", "postflop", "preflopFold", "postflopCall"] as const;
type ThinkKind = (typeof THINK_KINDS)[number];

export interface PlayerStats {
  hands: number;
  vpip: Ratio;
  pfr: Ratio;
  threeBet: Ratio;
  foldTo3Bet: Ratio;
  limp: Ratio;
  /** Bets and raises, and calls, after the flop. */
  postflop: { aggressive: number; calls: number };
  cbet: Ratio;
  turnCbet: Ratio;
  foldToCbet: Ratio;
  wtsd: Ratio;
  wsd: Ratio;
  /** First-in raises by first-in turns. */
  open: Record<Position, Ratio>;
  /** Postflop bets as a fraction of the pot before them. */
  betSizes: number[];
  /** Postflop raises: the part above the price, as a fraction of the pot after the call. */
  raiseSizes: number[];
  /** The first raise before the flop, in big blinds. */
  openBb: number[];
  /** The second raise before the flop as a multiple of the first. */
  threeBetX: number[];
  /** VPIP and PFR with strong and with weak starting hands. */
  strong: { vpip: Ratio; pfr: Ratio };
  weak: { vpip: Ratio; pfr: Ratio };
  foldFree: number;
  /** Net result in big blinds. */
  wonBb: number;
  think: Record<ThinkKind, number[]>;
}

export interface Stats {
  players_: number;
  hands: number;
  seed: number;
  players: Map<string, PlayerStats>;
  /** The name of the player that is not a bot, if one played. */
  baseline: string | null;
}

const ratio = (): Ratio => ({ k: 0, n: 0 });

function emptyStats(): PlayerStats {
  return {
    hands: 0, vpip: ratio(), pfr: ratio(), threeBet: ratio(), foldTo3Bet: ratio(), limp: ratio(), postflop: { aggressive: 0, calls: 0 },
    cbet: ratio(), turnCbet: ratio(), foldToCbet: ratio(), wtsd: ratio(), wsd: ratio(),
    open: { UTG: ratio(), HJ: ratio(), CO: ratio(), BTN: ratio(), SB: ratio(), BB: ratio() },
    betSizes: [], raiseSizes: [], openBb: [], threeBetX: [], foldFree: 0, wonBb: 0,
    strong: { vpip: ratio(), pfr: ratio() }, weak: { vpip: ratio(), pfr: ratio() },
    think: { fold: [], check: [], call: [], raise: [], preflop: [], postflop: [], preflopFold: [], postflopCall: [] },
  };
}

/** Positions by their distance after the button. A short table drops the early ones first. */
function positionOf(offset: number, players: number): Position {
  if (offset === 0) return "BTN";
  if (players === 2) return "BB";
  if (offset === 1) return "SB";
  if (offset === 2) return "BB";
  return POSITIONS[offset - 3 + Math.max(0, 6 - players)] as Position;
}

/** A seed of its own for each use, so that how one seat plays never moves the cards of a later hand. */
const derive = (...parts: number[]): number => parts.reduce((h, p) => Math.imul(h ^ p, 0x01000193) >>> 0, 0x811c9dc5);

function shuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

/** Hands for which the same bots keep the same seats: every button position comes up equally often at 2 to 6 seats. */
const BLOCK = 60;
const SEAT_DEPTH_BB = 100;
const SHORT_SHARE = 0.2;
const SHORTEST_BB = 20;

/** Plays one hand, counting into `of[seat]`. The engine throws on an illegal move. */
function playHand(seated: readonly Contender[], of: readonly PlayerStats[], stacks: readonly bigint[], deck: readonly number[], prevButton: number, decisionSeed: () => number): void {
  const n = seated.length;
  const holes = seated.map((_, i) => [deck[2 * i], deck[2 * i + 1]] as [number, number]);
  const table = new Table(stacks, deck.slice(2 * n, 2 * n + 5), prevButton, HAND_FEE);
  const button = table.state.buttonPos;

  const acted = seated.map(() => false);
  const voluntary = seated.map(() => false);
  const raisedPre = seated.map(() => false);
  const foldedPre = seated.map(() => false);
  const had3BetChance = seated.map(() => false);
  const hadFoldTo3Bet = seated.map(() => false);
  const hadFlopTurn = seated.map(() => false);
  const hadTurnTurn = seated.map(() => false);
  const facedCbet = seated.map(() => false);
  let preRaises = 0;
  let firstRaiser = -1;
  let lastRaiser = -1;
  let openTo = 0n;
  let limpedOrRaised = false;
  /** Bets and raises on the current street. */
  let streetRaises = 0;
  let street = 0;
  let cbettor = -1;

  for (let moves = 0; table.turn !== null; moves++) {
    if (moves > 200) throw new Error("the hand does not end");
    const seat = table.turn;
    const before = table.state;
    const legal = legalActions(before)!;
    if (before.street !== street) {
      street = before.street;
      streetRaises = 0;
    }
    const player = seated[seat] as Contender;
    const s = of[seat] as PlayerStats;
    const { move, thinkMs } = player.act(table.view(), seat, holes[seat] as [number, number], mulberry(decisionSeed()));
    const folds = move.action === 0;
    const calls = move.action === 2;
    const raises = move.action === 3;
    const potBefore = before.committed.reduce((a, b) => a + b, 0n);

    if (folds && legal.check) s.foldFree++;
    if (player.isBot) {
      const kind = (["fold", "check", "call", "raise"] as const)[move.action];
      s.think[kind].push(thinkMs);
      s.think[street === 0 ? "preflop" : "postflop"].push(thinkMs);
      if (street === 0 && folds) s.think.preflopFold.push(thinkMs);
      if (street > 0 && calls) s.think.postflopCall.push(thinkMs);
    }

    if (street === 0) {
      if (preRaises === 0 && !limpedOrRaised) {
        const at = s.open[positionOf((seat - button + n) % n, n)];
        if (positionOf((seat - button + n) % n, n) !== "BB") {
          at.n++;
          if (raises) at.k++;
        }
      }
      // The first turn, with no raise before it; the big blind's free option is no chance to limp.
      if (!acted[seat] && preRaises === 0 && !legal.check) {
        s.limp.n++;
        if (calls) s.limp.k++;
      }
      if (preRaises === 1 && firstRaiser !== seat && legal.raiseTo !== null && !had3BetChance[seat]) {
        had3BetChance[seat] = true;
        s.threeBet.n++;
        if (raises) s.threeBet.k++;
      }
      if (preRaises === 2 && firstRaiser === seat && !hadFoldTo3Bet[seat]) {
        hadFoldTo3Bet[seat] = true;
        s.foldTo3Bet.n++;
        if (folds) s.foldTo3Bet.k++;
      }
      acted[seat] = true;
      if (calls || raises) {
        voluntary[seat] = true;
        limpedOrRaised = true;
      }
      if (folds) foldedPre[seat] = true;
      if (raises) {
        raisedPre[seat] = true;
        if (preRaises === 0) {
          firstRaiser = seat;
          openTo = move.amount;
          s.openBb.push(Number(move.amount) / Number(BB));
        } else if (preRaises === 1) s.threeBetX.push(Number(move.amount) / Number(openTo));
        preRaises++;
        lastRaiser = seat;
      }
    } else {
      if (calls) s.postflop.calls++;
      if (raises) {
        s.postflop.aggressive++;
        if (before.betToMatch === 0n) s.betSizes.push(Number(move.amount) / Number(potBefore));
        else s.raiseSizes.push(Number(move.amount - before.betToMatch) / Number(potBefore + (legal.call ?? 0n)));
      }
      const unbet = before.betToMatch === 0n && legal.raiseTo !== null;
      if (street === 1) {
        if (seat === lastRaiser && !hadFlopTurn[seat] && unbet) {
          s.cbet.n++;
          if (raises) {
            s.cbet.k++;
            cbettor = seat;
          }
        } else if (cbettor >= 0 && seat !== cbettor && streetRaises === 1 && !facedCbet[seat]) {
          facedCbet[seat] = true;
          s.foldToCbet.n++;
          if (folds) s.foldToCbet.k++;
        }
        hadFlopTurn[seat] = true;
      } else if (street === 2) {
        if (seat === cbettor && !hadTurnTurn[seat] && unbet) {
          s.turnCbet.n++;
          if (raises) s.turnCbet.k++;
        }
        hadTurnTurn[seat] = true;
      }
      if (raises) streetRaises++;
    }
    table.play(move);
  }

  const end = table.state;
  const scores = end.folded.map((f, i) => (f ? 0 : rank7([...(holes[i] as [number, number]), ...table.board])));
  const { payouts, pots, handFee } = settle(end, scores);
  const atShowdown = end.folded.filter((f) => !f).length >= 2 && end.street >= LAST_STREET;
  for (let i = 0; i < n; i++) {
    const s = of[i] as PlayerStats;
    s.hands++;
    s.wonBb += Number((payouts[i] as bigint) - (end.committed[i] as bigint) - handFee) / Number(BB);
    if (acted[i]) {
      const place = handPercentile(...(holes[i] as [number, number]));
      const group = place < STRONG_SHARE ? s.strong : place >= WEAK_SHARE ? s.weak : null;
      if (group) {
        group.vpip.n++;
        group.pfr.n++;
        if (voluntary[i]) group.vpip.k++;
        if (raisedPre[i]) group.pfr.k++;
      }
      s.vpip.n++;
      s.pfr.n++;
      if (voluntary[i]) s.vpip.k++;
      if (raisedPre[i]) s.pfr.k++;
    }
    if (end.flopDealt && !foldedPre[i]) {
      s.wtsd.n++;
      if (atShowdown && !end.folded[i]) {
        s.wtsd.k++;
        s.wsd.n++;
        if (pots.some((p) => p.winners.some((w) => w.pos === i))) s.wsd.k++;
      }
    }
  }
}

/** `hands` hands at a table of `mix.players`. Stacks start anew each hand: mostly 100 big blinds, some 20 to 100. */
export function run(mix: Mix, hands: number, seed: number): Stats {
  const others = mix.baseline ? [mix.baseline] : [];
  const players = new Map<string, PlayerStats>([...mix.bots, ...others].map((c) => [c.name, emptyStats()]));
  let seated: Contender[] = [];
  for (let h = 0; h < hands; h++) {
    const block = Math.floor(h / BLOCK);
    if (h % BLOCK === 0) {
      const sitting = Array.from({ length: mix.players - others.length }, (_, i) => mix.bots[(block + i) % mix.bots.length] as Contender);
      seated = shuffle([...sitting, ...others], mulberry(derive(seed, mix.players, 3, block)));
    }
    // The cards and the stacks come from a source of their own.
    const deal = mulberry(derive(seed, mix.players, 1, h));
    const deck = shuffle(Array.from({ length: 52 }, (_, i) => i), deal);
    const stacks = seated.map(() => {
      const short = deal() < SHORT_SHARE;
      const depth = SHORTEST_BB + Math.floor(deal() * (SEAT_DEPTH_BB - SHORTEST_BB));
      return BB * BigInt(short ? depth : SEAT_DEPTH_BB);
    });
    let decision = 0;
    // The button is the seat after `prevButton`.
    playHand(seated, seated.map((c) => players.get(c.name)!), stacks, deck, h % mix.players, () => derive(seed, mix.players, 2, h, decision++));
  }
  return { players_: mix.players, hands, seed, players, baseline: mix.baseline?.name ?? null };
}

/** All of `items` counted as one player. */
export function pool(items: readonly PlayerStats[]): PlayerStats {
  const merge = (into: unknown, from: unknown): unknown => {
    if (typeof from === "number") return (into as number) + from;
    if (Array.isArray(from)) return (into as number[]).concat(from as number[]);
    return Object.fromEntries(Object.entries(from as object).map(([key, v]) => [key, merge((into as Record<string, unknown>)[key], v)]));
  };
  return items.reduce((total, s) => merge(total, s) as PlayerStats, emptyStats());
}

const share = ({ k, n }: Ratio): string => (n === 0 ? "- (0)" : `${((100 * k) / n).toFixed(1)} (${n})`);

const quantile = (sorted: readonly number[], q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] as number;

function sizes(values: readonly number[]): string {
  if (values.length === 0) return "-";
  const v = [...values].sort((a, b) => a - b);
  return [0.1, 0.5, 0.9].map((q) => quantile(v, q).toFixed(2)).join("/");
}

function extent(values: readonly number[]): string {
  if (values.length === 0) return "-";
  const distinct = new Set(values.map((x) => x.toFixed(2))).size;
  const sorted = [...values].sort((a, b) => a - b);
  return `${quantile(sorted, 0).toFixed(2)}..${quantile(sorted, 1).toFixed(2)} #${distinct}`;
}

function times(values: readonly number[]): string {
  if (values.length === 0) return "-";
  const v = [...values].sort((a, b) => a - b);
  return [0.5, 0.9, 1, 0].map((q) => quantile(v, q).toFixed(0)).join("/");
}

const ROWS: readonly (readonly [string, (s: PlayerStats) => string])[] = [
  ["hands", (s) => String(s.hands)],
  ["VPIP %", (s) => share(s.vpip)],
  ["PFR %", (s) => share(s.pfr)],
  ["3-bet %", (s) => share(s.threeBet)],
  ["fold to 3-bet %", (s) => share(s.foldTo3Bet)],
  ["limp %", (s) => share(s.limp)],
  ["VPIP strong hands %", (s) => share(s.strong.vpip)],
  ["VPIP weak hands %", (s) => share(s.weak.vpip)],
  ["PFR strong hands %", (s) => share(s.strong.pfr)],
  ["PFR weak hands %", (s) => share(s.weak.pfr)],
  ["aggression factor", (s) => (s.postflop.calls === 0 ? "-" : (s.postflop.aggressive / s.postflop.calls).toFixed(2))],
  ["  bets+raises/calls", (s) => `${s.postflop.aggressive}/${s.postflop.calls}`],
  ["flop c-bet %", (s) => share(s.cbet)],
  ["turn c-bet %", (s) => share(s.turnCbet)],
  ["fold to flop c-bet %", (s) => share(s.foldToCbet)],
  ["WTSD %", (s) => share(s.wtsd)],
  ["W$SD %", (s) => share(s.wsd)],
  ...POSITIONS.filter((p) => p !== "BB").map((p): [string, (s: PlayerStats) => string] => [`open ${p} %`, (s) => share(s.open[p])]),
  ["bet/pot p10/50/90", (s) => sizes(s.betSizes)],
  ["  min..max #distinct", (s) => extent(s.betSizes)],
  ["raise/pot p10/50/90", (s) => sizes(s.raiseSizes)],
  ["  min..max #distinct", (s) => extent(s.raiseSizes)],
  ["open BB p10/50/90", (s) => sizes(s.openBb)],
  ["  min..max #distinct", (s) => extent(s.openBb)],
  ["3-bet x p10/50/90", (s) => sizes(s.threeBetX)],
  ["  min..max #distinct", (s) => extent(s.threeBetX)],
  ["folds, check free", (s) => String(s.foldFree)],
  ["won BB/100", (s) => (s.hands === 0 ? "-" : ((100 * s.wonBb) / s.hands).toFixed(1))],
  ...THINK_KINDS.map((k): [string, (s: PlayerStats) => string] => [`think ms ${k}`, (s) => times(s.think[k])]),
];

const LABEL_WIDTH = 24;
const COLUMN_WIDTH = 22;

/** One text table per table size: each bot, all bots together, and the baseline. Numbers in brackets are chances. */
export function format(results: readonly Stats[]): string {
  const out = ["Percentages are followed by (chances). Think times are median/p90/max/min. Sizes are p10/median/p90."];
  for (const stats of results) {
    const { baseline } = stats;
    const bots = [...stats.players.keys()].filter((n) => n !== baseline);
    const columns: [string, PlayerStats][] = [
      ...bots.map((n): [string, PlayerStats] => [n, stats.players.get(n)!]),
      ["all bots", pool(bots.map((n) => stats.players.get(n)!))],
      ...(baseline === null ? [] : [[baseline, stats.players.get(baseline)!] as [string, PlayerStats]]),
    ];
    out.push("", `=== ${stats.players_} players, ${stats.hands} hands, seed ${stats.seed} ===`);
    out.push("".padEnd(LABEL_WIDTH) + columns.map(([n]) => n.padStart(COLUMN_WIDTH)).join(""));
    for (const [label, cell] of ROWS) out.push(label.padEnd(LABEL_WIDTH) + columns.map(([, s]) => cell(s).padStart(COLUMN_WIDTH)).join(""));
  }
  return out.join("\n");
}
