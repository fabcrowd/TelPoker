// The statistics harness: first its definitions, pinned with scripted players, then a run of the house bots.
import { mulberry } from "@telcoinpoker/shared";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { PERSONAS, personaFor } from "../../src/bot/persona";
import type { Move } from "../../src/bot/strategy";
import {
  BANDS, BET_OF_POT, CARD_USE, MIN_CHANCES, MIN_DISTINCT_BET_SIZES, MIN_DISTINCT_PREFLOP_SIZES, MIN_DISTINCT_RAISE_SIZES,
  OPEN_BB, PERSONA_NAMES, RAISE_OF_POT, TAG_OPENS, TAG_SHORT_VPIP, THREE_BET_TIMES, WORST_VS_BASELINE_BB_PER_100, type Band, type PersonaBands, type PersonaName,
} from "./bands";
import { Table, call, check, fold, raise } from "./handTable";
import { BASELINE, HOUSE_BOTS, botContender, format, pool, run, type Contender, type Mix, type PlayerStats, type Ratio, type Stats } from "./botStats";

// The engine's rank7 tries all 21 five-card subsets, which would leave a run of thousands of hands taking many minutes.
// In this file only it is replaced by one that returns the same score (pinned below) about a hundred times faster.
const { fastRank7 } = vi.hoisted(() => {
  const straightTop = (mask: number): number => {
    for (let top = 12; top >= 4; top--) if (((mask >> (top - 4)) & 31) === 31) return top;
    return (mask & 0x100f) === 0x100f ? 3 : -1;
  };
  const pack = (category: number, ranks: readonly number[]): number => {
    let score = category << 20;
    for (let i = 0; i < 5; i++) score |= (ranks[i] ?? 0) << (16 - 4 * i);
    return score >>> 0;
  };
  const counts = new Array<number>(13).fill(0);
  const suits = [0, 0, 0, 0];
  const highest = (mask: number, howMany: number): number[] => {
    const ranks: number[] = [];
    for (let r = 12; r >= 0 && ranks.length < howMany; r--) if (mask & (1 << r)) ranks.push(r);
    return ranks;
  };
  return {
    fastRank7: (cards: readonly number[]): number => {
      counts.fill(0);
      suits.fill(0);
      let all = 0;
      for (const card of cards) {
        const r = card % 13;
        const s = (card / 13) | 0;
        counts[r] = (counts[r] as number) + 1;
        suits[s] = (suits[s] as number) | (1 << r);
        all |= 1 << r;
      }
      const flush = suits.find((mask) => highest(mask, 5).length === 5);
      if (flush !== undefined && straightTop(flush) >= 0) return pack(8, [straightTop(flush)]);
      let quads = 0;
      let trips = 0;
      let pairs = 0;
      for (let r = 0; r < 13; r++) {
        if (counts[r] === 4) quads |= 1 << r;
        else if (counts[r] === 3) trips |= 1 << r;
        else if (counts[r] === 2) pairs |= 1 << r;
      }
      if (quads) return pack(7, [...highest(quads, 1), ...highest(all & ~quads, 1)]);
      const [three] = highest(trips, 1);
      if (three !== undefined) {
        const [two] = highest((trips | pairs) & ~(1 << three), 1);
        if (two !== undefined) return pack(6, [three, two]);
      }
      if (flush !== undefined) return pack(5, highest(flush, 5));
      if (straightTop(all) >= 0) return pack(4, [straightTop(all)]);
      if (three !== undefined) return pack(3, [three, ...highest(all & ~(1 << three), 2)]);
      const [high, low] = highest(pairs, 2);
      if (high !== undefined && low !== undefined) return pack(2, [high, low, ...highest(all & ~(1 << high) & ~(1 << low), 1)]);
      if (high !== undefined) return pack(1, [high, ...highest(all & ~(1 << high), 3)]);
      return pack(0, highest(all, 5));
    },
  };
});
vi.mock("@telcoinpoker/shared", async (original) => ({ ...(await original<object>()), rank7: fastRank7 }));
// Since 2026-12-25 the strategy lives inside @telcoinpoker/shared and reaches rank7 by a relative import,
// which the mock of the package's entry above does not cover.
vi.mock("../../../packages/shared/dist/engine/rank7.js", async (original) => ({ ...(await original<object>()), rank7: fastRank7 }));

interface Seen {
  street: number;
  raises: number;
  legal: NonNullable<NonNullable<ReturnType<Table["view"]>["hand"]>["turn"]>["legal"];
}

/** A player that decides from the street, the raises already made on it and what is legal. */
function scripted(name: string, choose: (s: Seen) => Move): Contender {
  return {
    name,
    isBot: true,
    act: (view) => {
      const hand = view.hand!;
      const price = new Map<number, bigint>([[0, BigInt(view.rules.bigBlind)]]);
      let raises = 0;
      for (const a of hand.actions ?? []) {
        if (a.seq < 0) continue;
        if (BigInt(a.to) > (price.get(a.street) ?? 0n)) {
          price.set(a.street, BigInt(a.to));
          if (a.street === hand.street) raises++;
        }
      }
      return { move: choose({ street: hand.street, raises, legal: hand.turn!.legal }), thinkMs: 100 };
    },
  };
}

const passive = (s: Seen): Move => (s.legal.check ? check : call);
const raiseMin = (s: Seen): Move => (s.legal.raiseMin === null ? passive(s) : raise(BigInt(s.legal.raiseMin)));

const folder = scripted("folder", (s) => (s.legal.check ? check : fold));
const station = scripted("station", passive);
/** Raises before the flop when nobody has, and bets whenever nobody has bet. */
const aggressor = scripted("aggressor", (s) => (s.raises === 0 ? raiseMin(s) : passive(s)));
/** Raises first in, and folds to a raise over it. */
const opener = scripted("opener", (s) => (s.raises === 0 ? raiseMin(s) : s.legal.check ? check : fold));
/** Raises again every time it faces one raise before the flop. */
const threeBettor = scripted("threeBettor", (s) => (s.street === 0 && s.raises === 1 ? raiseMin(s) : passive(s)));
/** Calls before the flop, folds to any bet after it. */
const flopFolder = scripted("flopFolder", (s) => (s.street === 0 ? passive(s) : s.legal.check ? check : fold));
/** Folds even when a check is free. */
const openFolder = scripted("openFolder", () => fold);

const HANDS = 120;
const duel = (a: Contender, b: Contender): Stats => run({ players: 2, bots: [a], baseline: b }, HANDS, 7);
const of = (stats: Stats, name: string): PlayerStats => stats.players.get(name)!;

describe("the fast hand ranking", () => {
  it("scores as the engine's does", async () => {
    const real = (await vi.importActual<{ rank7: (cards: readonly number[]) => number }>("@telcoinpoker/shared")).rank7;
    const rng = mulberry(3);
    for (let n = 0; n < 30_000; n++) {
      // Every other deal from 20 cards of two suits, so that the rare categories turn up often.
      const deck = n % 2 === 0 ? Array.from({ length: 52 }, (_, i) => i) : [0, 1, 2, 3, 4, 8, 9, 10, 11, 12].flatMap((r) => [r, r + 13]);
      const cards = Array.from({ length: 5 + (n % 3) }, () => deck.splice(Math.floor(rng() * deck.length), 1)[0] as number);
      expect([cards, fastRank7(cards)]).toEqual([cards, real(cards)]);
    }
  });
});

describe("the public view of the test table", () => {
  it("names the engine's button seat", () => {
    for (const prev of [null, 0, 1, 2]) {
      const t = new Table([1000n, 1000n, 1000n], [0, 1, 2, 3, 4], prev);
      expect(t.view().hand?.buttonSeat).toBe(t.state.seatNumbers[t.state.buttonPos]);
    }
  });
});

describe("what the statistics count", () => {
  it("counts neither blinds nor a walk, and no showdown when everybody folds", () => {
    const stats = run({ players: 6, bots: [1, 2, 3, 4, 5].map((i) => ({ ...folder, name: `f${i}` })), baseline: folder }, HANDS, 7);
    const p = of(stats, "f1");
    expect(p.hands).toBe(HANDS);
    // One hand in six it is the big blind and everybody folds to it: a walk.
    expect(p.vpip).toEqual({ k: 0, n: HANDS - HANDS / 6 });
    expect(p.pfr).toEqual({ k: 0, n: HANDS - HANDS / 6 });
    expect(p.wtsd.n).toBe(0);
    expect(p.foldFree).toBe(0);
    for (const at of ["UTG", "HJ", "CO", "BTN", "SB"] as const) expect(p.open[at]).toEqual({ k: 0, n: HANDS / 6 });
    expect(p.open.BB.n).toBe(0);
  });

  it("does not count a checked option as voluntary, and counts limps", () => {
    const stats = duel(station, { ...station, name: "other" });
    const p = of(stats, "station");
    expect(p.vpip).toEqual({ k: HANDS / 2, n: HANDS });
    expect(p.pfr).toEqual({ k: 0, n: HANDS });
    expect(p.limp).toEqual({ k: HANDS / 2, n: HANDS / 2 });
    expect(p.wtsd).toEqual({ k: HANDS, n: HANDS });
    expect(p.wsd.n).toBe(HANDS);
    // Every showdown has a winner, or two on a split pot.
    expect(p.wsd.k + of(stats, "other").wsd.k).toBeGreaterThanOrEqual(HANDS);
    expect(p.postflop).toEqual({ aggressive: 0, calls: 0 });
  });

  it("counts raises, c-bets on the flop and turn, and calls after the flop", () => {
    const stats = duel(aggressor, station);
    const a = of(stats, "aggressor");
    const s = of(stats, "station");
    expect(a.pfr).toEqual({ k: HANDS, n: HANDS });
    expect(a.cbet).toEqual({ k: HANDS, n: HANDS });
    expect(a.turnCbet).toEqual({ k: HANDS, n: HANDS });
    expect(s.foldToCbet).toEqual({ k: 0, n: HANDS });
    expect(a.postflop).toEqual({ aggressive: 3 * HANDS, calls: 0 });
    expect(s.postflop).toEqual({ aggressive: 0, calls: 3 * HANDS });
    // Only the button's first turn faces no raise.
    expect(s.limp).toEqual({ k: HANDS / 2, n: HANDS / 2 });
    expect(a.open.BTN).toEqual({ k: HANDS / 2, n: HANDS / 2 });
    expect(a.betSizes.length).toBe(3 * HANDS);
    expect(a.openBb.every((x) => x === 2)).toBe(true);
    expect(s.foldToCbet.n).toBe(HANDS);
  });

  it("counts a fold to a c-bet, and no showdown for who folded", () => {
    const stats = duel(aggressor, flopFolder);
    expect(of(stats, "flopFolder").foldToCbet).toEqual({ k: HANDS, n: HANDS });
    expect(of(stats, "flopFolder").wtsd).toEqual({ k: 0, n: HANDS });
    expect(of(stats, "aggressor").turnCbet.n).toBe(0);
  });

  it("counts 3-bets and folds to them", () => {
    const stats = duel(opener, threeBettor);
    const o = of(stats, "opener");
    const t = of(stats, "threeBettor");
    expect(t.threeBet).toEqual({ k: HANDS, n: HANDS });
    expect(o.foldTo3Bet).toEqual({ k: HANDS, n: HANDS });
    expect(o.threeBet.n).toBe(0);
    expect(t.foldTo3Bet.n).toBe(0);
    expect(t.threeBetX.length).toBe(HANDS);
  });

  it("counts a fold where a check was free", () => {
    expect(of(duel(openFolder, station), "openFolder").foldFree).toBeGreaterThan(0);
  });

  it("repeats exactly with the same seed", () => {
    const mix: Mix = { players: 3, bots: HOUSE_BOTS, baseline: BASELINE };
    expect(format([run(mix, 30, 5)])).toBe(format([run(mix, 30, 5)]));
  });
});

/** The pinned seed; BOT_STATS_SEED measures another deal of the cards, and every assertion must hold for it too. */
const SEED = Number(process.env.BOT_STATS_SEED ?? 20261225);
/** Hands at the six-seat table the bands are measured at; the other runs grow and shrink with it. */
const SIX = Number(process.env.BOT_STATS_HANDS ?? 16_000);
const scaled = (hands: number): number => Math.max(60, Math.round((hands * SIX) / 16_000));

/** Hands of the run of jittered bots, per 16000 at the measured table, and the fewest chances a measure is judged from. */
const JITTER_HANDS = 5000;
const JITTER_MIN_CHANCES = 50;
/** Fewer chances than this heads-up and "never" or "always" may be chance. */
const HEADS_UP_CHANCES = 40;

const percent = ({ k, n }: Ratio): number => (100 * k) / n;
const MEASURES: Readonly<Record<keyof PersonaBands, (s: PlayerStats) => Ratio>> = {
  vpip: (s) => s.vpip,
  pfr: (s) => s.pfr,
  threeBet: (s) => s.threeBet,
  foldTo3Bet: (s) => s.foldTo3Bet,
  limp: (s) => s.limp,
  aggression: (s) => ({ k: s.postflop.aggressive, n: s.postflop.calls }),
  cbet: (s) => s.cbet,
  turnCbet: (s) => s.turnCbet,
  foldToCbet: (s) => s.foldToCbet,
  wtsd: (s) => s.wtsd,
  wsd: (s) => s.wsd,
};
const value = (s: PlayerStats, measure: keyof PersonaBands): number => {
  const r = MEASURES[measure](s);
  return measure === "aggression" ? r.k / r.n : percent(r);
};
const median = (values: readonly number[], q = 0.5): number => {
  const v = [...values].sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor(q * v.length))] as number;
};
const inside = (label: string, x: number, [min, max]: Band): void => {
  expect.soft(x, `${label} ${x.toFixed(2)} below ${min}`).toBeGreaterThanOrEqual(min);
  expect.soft(x, `${label} ${x.toFixed(2)} above ${max}`).toBeLessThanOrEqual(max);
};

describe("the house bots as they play", () => {
  let six: Stats;
  /** Bots only at four, three and two seats. */
  let short: Stats[];
  /** Each personality against the policy that never looks at its cards, heads-up and at six seats. */
  let versus: [PersonaName, Stats][];
  let seconds = 0;
  /** A type's seats at the measured table, counted as one player. */
  const typed = (stats: Stats, type: PersonaName): PlayerStats => pool([...stats.players].filter(([name]) => name.replace(/\d+$/, "") === type).map(([, s]) => s));
  const bots = (stats: Stats): PlayerStats => pool([...stats.players].filter(([name]) => name !== stats.baseline).map(([, s]) => s));

  beforeAll(() => {
    const started = Date.now();
    // A third more hands at the measured table: the calling station raises seldom, so its turn c-bet chances come slowly.
    six = run({ players: 6, bots: HOUSE_BOTS }, Math.round(SIX * 1.35), SEED);
    short = [4, 3, 2].map((players) => run({ players, bots: HOUSE_BOTS }, scaled(3000), SEED));
    versus = PERSONA_NAMES.flatMap((type) => {
      const bot = botContender(type, PERSONAS[type]);
      return [2, 6].map((players): [PersonaName, Stats] => [type, run({ players, bots: [bot], baseline: BASELINE }, scaled(players === 2 ? 800 : 500), SEED)]);
    });
    seconds = (Date.now() - started) / 1000;
    if (process.env.BOT_STATS_PRINT === "1") {
      const which = process.env.BOT_STATS_BEFORE === "1" ? "the strategy of commit 9d5ec74" : "the current strategy";
      const chips = versus.map(([type, s]) => `${type} at ${s.players_}: ${((100 * s.players.get(type)!.wonBb) / s.players.get(type)!.hands).toFixed(0)}`);
      process.stdout.write(`Bots play ${which}.\n${format([six, ...short])}\n\nwon BB/100 against the baseline: ${chips.join(", ")}\nrun time: ${seconds.toFixed(1)} s\n`);
    }
  }, 600_000);

  it("make only legal moves and never fold when a check is free", () => {
    for (const stats of [six, ...short, ...versus.map(([, s]) => s)]) {
      expect(bots(stats).hands).toBeGreaterThan(0);
      expect(bots(stats).foldFree).toBe(0);
    }
  });

  it.each(PERSONA_NAMES)("plays like a %s: every band, each from enough chances", (type) => {
    const s = typed(six, type);
    for (const measure of Object.keys(MEASURES) as (keyof PersonaBands)[]) {
      expect.soft(MEASURES[measure](s).n, `${measure} chances`).toBeGreaterThanOrEqual(MIN_CHANCES);
      inside(measure, value(s, measure), BANDS[type][measure]);
    }
  });

  it("has personalities that differ", () => {
    const of6 = (measure: keyof PersonaBands) => PERSONA_NAMES.map((type) => value(typed(six, type), measure)) as [number, number, number, number];
    const vpip = of6("vpip");
    expect(vpip).toEqual([...vpip].sort((a, b) => a - b));
    const [, tag, lag, station] = of6("pfr");
    expect(lag).toBeGreaterThan(tag);
    expect(tag).toBeGreaterThan(station);
    for (const measure of ["aggression", "foldToCbet"] as const) {
      const all = of6(measure);
      expect(all[3], measure).toBe(Math.min(...all));
    }
  });

  it("opens wider the later its seat, and the tight-aggressive one inside the chart's bands", () => {
    for (const type of ["nit", "tag", "lag"] as const) {
      const { open } = typed(six, type);
      expect(percent(open.UTG), type).toBeLessThan(percent(open.CO));
      expect(percent(open.CO), type).toBeLessThan(percent(open.BTN));
    }
    const { open } = typed(six, "tag");
    for (const at of Object.keys(TAG_OPENS) as (keyof typeof TAG_OPENS)[]) {
      expect.soft(open[at].n, `open ${at} chances`).toBeGreaterThanOrEqual(MIN_CHANCES);
      inside(`open ${at}`, percent(open[at]), TAG_OPENS[at]);
    }
  });

  it("plays wider at a short table", () => {
    for (const stats of short.slice(0, 2)) inside(`vpip with ${stats.players_}`, percent(typed(stats, "tag").vpip), TAG_SHORT_VPIP[stats.players_ as 4 | 3]);
  });

  it("plays and raises its strong starting hands far more than its weak ones", () => {
    for (const type of PERSONA_NAMES) {
      const { strong, weak } = typed(six, type);
      for (const r of [strong.vpip, weak.vpip]) expect(r.n, type).toBeGreaterThanOrEqual(MIN_CHANCES);
      expect.soft(percent(strong.vpip) - percent(weak.vpip), `${type} vpip strong over weak`).toBeGreaterThanOrEqual(CARD_USE[type].vpip);
      expect.soft(percent(strong.pfr) - percent(weak.pfr), `${type} pfr strong over weak`).toBeGreaterThanOrEqual(CARD_USE[type].pfr);
    }
  });

  it("plays heads-up wider than at six seats, and does nothing always or never", () => {
    const duelled = short[2]!;
    expect(duelled.players_).toBe(2);
    for (const type of PERSONA_NAMES) {
      const s = typed(duelled, type);
      expect.soft(percent(s.vpip), `${type} vpip heads-up`).toBeGreaterThan(percent(typed(six, type).vpip));
      for (const measure of ["vpip", "pfr", "threeBet", "foldTo3Bet", "cbet", "foldToCbet", "wtsd", "wsd"] as const) {
        const r = MEASURES[measure](s);
        // Too few chances say nothing about "always".
        if (r.n < HEADS_UP_CHANCES) continue;
        expect.soft(r.k, `${type} ${measure} of ${r.n}`).toBeGreaterThan(0);
        expect.soft(r.k, `${type} ${measure} of ${r.n}`).toBeLessThan(r.n);
      }
    }
  });

  it("varies its sizes, and keeps them to what players bet", () => {
    for (const type of PERSONA_NAMES) {
      const s = typed(six, type);
      inside(`${type} raise p10`, median(s.raiseSizes, 0.1), RAISE_OF_POT);
      inside(`${type} raise p90`, median(s.raiseSizes, 0.9), RAISE_OF_POT);
      expect(new Set(s.raiseSizes.map((x) => x.toFixed(2))).size, type).toBeGreaterThanOrEqual(MIN_DISTINCT_RAISE_SIZES);
      expect(new Set(s.openBb).size, type).toBeGreaterThanOrEqual(MIN_DISTINCT_PREFLOP_SIZES);
      expect(new Set(s.threeBetX.map((x) => x.toFixed(2))).size, type).toBeGreaterThanOrEqual(MIN_DISTINCT_PREFLOP_SIZES);
      inside(`${type} bet p10`, median(s.betSizes, 0.1), BET_OF_POT);
      inside(`${type} bet p90`, median(s.betSizes, 0.9), BET_OF_POT);
      expect(new Set(s.betSizes.map((x) => x.toFixed(2))).size, type).toBeGreaterThanOrEqual(MIN_DISTINCT_BET_SIZES);
      inside(`${type} open in BB`, median(s.openBb), OPEN_BB);
      inside(`${type} 3-bet multiple`, median(s.threeBetX), THREE_BET_TIMES);
    }
  });

  it("loses no chips to a player that never looks at its cards", () => {
    for (const [type, stats] of versus) {
      const s = stats.players.get(type)!;
      expect((100 * s.wonBb) / s.hands, `${type} at ${stats.players_}`).toBeGreaterThanOrEqual(WORST_VS_BASELINE_BB_PER_100);
    }
  });

  it("takes longer over harder turns", () => {
    const { think } = bots(six);
    expect(median(think.preflopFold)).toBeLessThan(median(think.postflopCall));
    expect(median(think.preflopFold)).toBeLessThan(median(think.raise));
    expect(median(think.raise, 0.9)).toBeGreaterThan(median(think.fold));
    const all = [...think.preflop, ...think.postflop];
    expect(all.reduce((a, b) => Math.min(a, b), Infinity)).toBeGreaterThanOrEqual(600);
    expect(all.reduce((a, b) => Math.max(a, b), 0)).toBeLessThanOrEqual(12_000);
  });
});

describe("a bot's own personality", () => {
  const ADDRESSES = Array.from({ length: 40 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}`);

  it("comes from its address alone, gives all four types and differs between two of one type", () => {
    const personas = ADDRESSES.map(personaFor);
    expect(personas).toEqual(ADDRESSES.map((a) => personaFor(a.toUpperCase().replace("0X", "0x"))));
    expect([...new Set(personas.map((p) => p.name))].sort()).toEqual([...PERSONA_NAMES].sort());
    expect(new Set(personas.map((p) => JSON.stringify(p))).size).toBe(ADDRESSES.length);
    for (const p of personas) expect(p.tempo).toBeGreaterThanOrEqual(0.8);
    for (const p of personas) expect(p.tempo).toBeLessThanOrEqual(1.25);
  });

  it("stays inside all its type's bands, with slack for one bot's small sample", () => {
    // One address of each type, and a second tight-aggressive and loose-aggressive one, as at the measured table.
    const chosen: string[] = PERSONA_NAMES.map((type) => ADDRESSES.find((a) => personaFor(a).name === type)!);
    for (const type of ["tag", "lag"] as const) chosen.push(ADDRESSES.find((a) => personaFor(a).name === type && !chosen.includes(a))!);
    const seats = chosen.map((a, i) => botContender(`own${i}`, personaFor(a)));
    const stats = run({ players: 6, bots: seats }, scaled(JITTER_HANDS), SEED);
    let checked = 0;
    chosen.forEach((address, i) => {
      const type = personaFor(address).name;
      const s = stats.players.get(`own${i}`)!;
      for (const measure of Object.keys(MEASURES) as (keyof PersonaBands)[]) {
        const { k, n } = MEASURES[measure](s);
        if (n < JITTER_MIN_CHANCES) continue;
        checked++;
        const [min, max] = BANDS[type][measure];
        // Two standard errors of a share this size, on top of a fixed slack. The aggression factor is a ratio, not a share.
        const x = value(s, measure);
        const slack = measure === "aggression" ? 0.3 + 2 * x * Math.sqrt(1 / Math.max(1, k) + 1 / n) : 3 + 200 * Math.sqrt(((x / 100) * (1 - x / 100)) / n);
        inside(`own${i} (${type}) ${measure} of ${n}`, x, [min - slack, max + slack]);
      }
    });
    // At least VPIP, PFR and four more measures of each of the six.
    expect(checked).toBeGreaterThanOrEqual(6 * 6);
  }, 600_000);
});
