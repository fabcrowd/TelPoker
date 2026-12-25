import { describe, expect, it } from "vitest";
import { extractFacts } from "../../src/stats/facts";
import { addFacts, emptySums, toPlayerStats } from "../../src/stats/ratios";
import type { HandAction, HandRecord, PlayerHandFacts, Street } from "../../src/stats/types";

const PA = `0x${"a".repeat(40)}` as const;
const PB = `0x${"b".repeat(40)}` as const;
const PC = `0x${"c".repeat(40)}` as const;
const PD = `0x${"d".repeat(40)}` as const;
const ADDR = [PA, PB, PC, PD] as const;
const ENDED = new Date("2026-12-20T00:00:00.000Z");

type Act = [Street, number, HandAction["type"], bigint, boolean?];

function hand(
  handId: string,
  bb: bigint,
  last: Street,
  nSeats: number,
  acts: Act[],
  showdown: number[],
  results: [bigint, bigint][],
  rake: bigint,
): HandRecord {
  return {
    handId,
    tableId: "t1",
    endedAt: ENDED,
    bigBlindWei: bb,
    lastStreetDealt: last,
    seats: ADDR.slice(0, nSeats).map((player, seat) => ({ seat, player })),
    actions: acts.map(([street, seat, type, amountWei, allIn]) =>
      allIn ? { street, seat, type, amountWei, allIn } : { street, seat, type, amountWei },
    ),
    showdownSeats: showdown,
    results: results.map(([committedWei, collectedWei], seat) => ({ seat, committedWei, collectedWei })),
    rakeWei: rake,
  };
}

// Hand-written expectation: every flag false and every count zero unless overridden.
function exp(handId: string, seat: number, o: Partial<PlayerHandFacts>): PlayerHandFacts {
  return {
    handId,
    player: ADDR[seat] as `0x${string}`,
    endedAt: ENDED,
    vpip: false,
    pfr: false,
    threeBetOpp: false,
    threeBet: false,
    cbetOpp: false,
    cbet: false,
    aggPostflop: 0,
    callsPostflop: 0,
    sawFlop: false,
    wentToShowdown: false,
    wonAtShowdown: false,
    wonWhenSawFlop: false,
    netWei: 0n,
    netCentiBb: 0n,
    ...o,
  };
}

const BB = 100n;

// Seat 0 = SB, seat 1 = BB, seat 2 = first to act preflop.
const h1 = hand("h1", BB, "preflop", 3, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 2, "fold", 0n],
  ["preflop", 0, "fold", 0n],
], [], [[50n, 0n], [100n, 150n], [0n, 0n]], 0n);

const h2 = hand("h2", BB, "river", 2, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 0, "call", 50n],
  ["preflop", 1, "check", 0n],
  ["flop", 0, "check", 0n], ["flop", 1, "check", 0n],
  ["turn", 0, "check", 0n], ["turn", 1, "check", 0n],
  ["river", 0, "check", 0n], ["river", 1, "check", 0n],
], [0, 1], [[100n, 190n], [100n, 0n]], 10n);

const h3 = hand("h3", BB, "river", 3, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 2, "raise", 300n],
  ["preflop", 0, "fold", 0n],
  ["preflop", 1, "raise", 900n],
  ["preflop", 2, "call", 700n],
  ["flop", 1, "bet", 600n],
  ["flop", 2, "call", 600n],
  ["turn", 1, "check", 0n], ["turn", 2, "check", 0n],
  ["river", 1, "check", 0n], ["river", 2, "check", 0n],
], [1, 2], [[50n, 0n], [1600n, 3090n], [1600n, 0n]], 160n);

const h4 = hand("h4", BB, "preflop", 4, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 2, "raise", 300n],
  ["preflop", 3, "call", 300n],
  ["preflop", 0, "raise", 1050n],
  ["preflop", 1, "fold", 0n],
  ["preflop", 2, "fold", 0n],
  ["preflop", 3, "fold", 0n],
], [], [[1100n, 1800n], [100n, 0n], [300n, 0n], [300n, 0n]], 0n);

// Heads up: seat 0 raises preflop and checks the flop (missed c-bet), then folds to a turn bet.
const h5a = hand("h5a", BB, "turn", 2, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 0, "raise", 250n],
  ["preflop", 1, "call", 200n],
  ["flop", 1, "check", 0n], ["flop", 0, "check", 0n],
  ["turn", 1, "bet", 200n], ["turn", 0, "fold", 0n],
], [], [[300n, 0n], [500n, 760n]], 40n);

// Heads up: seat 1 donk bets the flop into the preflop raiser, who folds.
const h5b = hand("h5b", BB, "flop", 2, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 0, "raise", 250n],
  ["preflop", 1, "call", 200n],
  ["flop", 1, "bet", 300n],
  ["flop", 0, "fold", 0n],
], [], [[300n, 0n], [600n, 855n]], 45n);

const h6 = hand("h6", BB, "river", 2, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 0, "raise", 950n, true],
  ["preflop", 1, "call", 900n, true],
], [0, 1], [[1000n, 1900n], [1000n, 0n]], 100n);

const h7 = hand("h7", BB, "river", 2, [
  ["preflop", 0, "postSmallBlind", 50n],
  ["preflop", 1, "postBigBlind", 100n],
  ["preflop", 0, "call", 50n],
  ["preflop", 1, "check", 0n],
  ["flop", 0, "check", 0n], ["flop", 1, "check", 0n],
  ["turn", 0, "check", 0n], ["turn", 1, "check", 0n],
  ["river", 0, "check", 0n], ["river", 1, "check", 0n],
], [0, 1], [[100n, 95n], [100n, 95n]], 10n);

// Big blind of 3 wei: net of 1 wei is 100/3 = 33.33 centi-BB, which rounds to 33.
const h8 = hand("h8", 3n, "preflop", 2, [
  ["preflop", 0, "postSmallBlind", 1n],
  ["preflop", 1, "postBigBlind", 3n],
  ["preflop", 0, "fold", 0n],
], [], [[1n, 0n], [3n, 4n]], 0n);

describe("extractFacts golden hands", () => {
  it("fold-around: BB wins the blinds without VPIP", () => {
    expect(extractFacts(h1)).toEqual([
      exp("h1", 0, { netWei: -50n, netCentiBb: -50n }),
      exp("h1", 1, { netWei: 50n, netCentiBb: 50n }),
      exp("h1", 2, {}),
    ]);
  });

  it("SB completes, BB checks to showdown; rake taken on a flop hand", () => {
    expect(extractFacts(h2)).toEqual([
      exp("h2", 0, {
        vpip: true, sawFlop: true, wentToShowdown: true, wonAtShowdown: true, wonWhenSawFlop: true,
        netWei: 90n, netCentiBb: 90n,
      }),
      exp("h2", 1, { sawFlop: true, wentToShowdown: true, netWei: -100n, netCentiBb: -100n }),
    ]);
  });

  it("open raise, 3-bet, call, flop c-bet by the 3-bettor, original raiser calls", () => {
    expect(extractFacts(h3)).toEqual([
      exp("h3", 0, { threeBetOpp: true, netWei: -50n, netCentiBb: -50n }),
      exp("h3", 1, {
        vpip: true, pfr: true, threeBetOpp: true, threeBet: true, cbetOpp: true, cbet: true,
        aggPostflop: 1, sawFlop: true, wentToShowdown: true, wonAtShowdown: true, wonWhenSawFlop: true,
        netWei: 1490n, netCentiBb: 1490n,
      }),
      exp("h3", 2, {
        vpip: true, pfr: true, callsPostflop: 1, sawFlop: true, wentToShowdown: true,
        netWei: -1600n, netCentiBb: -1600n,
      }),
    ]);
  });

  it("squeeze: raise, call, re-raise; the caller had a 3-bet opportunity", () => {
    expect(extractFacts(h4)).toEqual([
      exp("h4", 0, { vpip: true, pfr: true, threeBetOpp: true, threeBet: true, netWei: 700n, netCentiBb: 700n }),
      exp("h4", 1, { netWei: -100n, netCentiBb: -100n }),
      exp("h4", 2, { vpip: true, pfr: true, netWei: -300n, netCentiBb: -300n }),
      exp("h4", 3, { vpip: true, threeBetOpp: true, netWei: -300n, netCentiBb: -300n }),
    ]);
  });

  it("missed c-bet: the aggressor checks the flop", () => {
    expect(extractFacts(h5a)).toEqual([
      exp("h5a", 0, { vpip: true, pfr: true, cbetOpp: true, sawFlop: true, netWei: -300n, netCentiBb: -300n }),
      exp("h5a", 1, {
        vpip: true, threeBetOpp: true, aggPostflop: 1, sawFlop: true, wonWhenSawFlop: true,
        netWei: 260n, netCentiBb: 260n,
      }),
    ]);
  });

  it("no c-bet opportunity when a donk bet comes first", () => {
    expect(extractFacts(h5b)).toEqual([
      exp("h5b", 0, { vpip: true, pfr: true, sawFlop: true, netWei: -300n, netCentiBb: -300n }),
      exp("h5b", 1, {
        vpip: true, threeBetOpp: true, aggPostflop: 1, sawFlop: true, wonWhenSawFlop: true,
        netWei: 255n, netCentiBb: 255n,
      }),
    ]);
  });

  it("preflop all-in run-out to showdown: saw flop, no c-bet opportunity", () => {
    expect(extractFacts(h6)).toEqual([
      exp("h6", 0, {
        vpip: true, pfr: true, sawFlop: true, wentToShowdown: true, wonAtShowdown: true, wonWhenSawFlop: true,
        netWei: 900n, netCentiBb: 900n,
      }),
      exp("h6", 1, {
        vpip: true, threeBetOpp: true, sawFlop: true, wentToShowdown: true,
        netWei: -1000n, netCentiBb: -1000n,
      }),
    ]);
  });

  it("split pot: both players win at showdown", () => {
    expect(extractFacts(h7)).toEqual([
      exp("h7", 0, {
        vpip: true, sawFlop: true, wentToShowdown: true, wonAtShowdown: true, wonWhenSawFlop: true,
        netWei: -5n, netCentiBb: -5n,
      }),
      exp("h7", 1, {
        sawFlop: true, wentToShowdown: true, wonAtShowdown: true, wonWhenSawFlop: true,
        netWei: -5n, netCentiBb: -5n,
      }),
    ]);
  });

  // Heads up, seat 1 wins 1 wei from seat 0, so the true values are +-100/bb centi-BB.
  const oneWei = (bb: bigint) =>
    extractFacts(
      hand("r", bb, "preflop", 2, [
        ["preflop", 0, "postSmallBlind", 1n],
        ["preflop", 1, "postBigBlind", bb],
        ["preflop", 0, "fold", 0n],
      ], [], [[1n, 0n], [bb, bb + 1n]], 0n),
    ).map((f) => f.netCentiBb);

  it.each([
    ["1/3", 300n, 0n],
    ["1/2", 200n, 1n],
    ["2/3", 150n, 1n],
  ])("rounds +-%s centi-BB to the nearest, ties away from zero, and stays zero-sum", (_name, bb, rounded) => {
    const [loser, winner] = oneWei(bb);
    expect(winner).toBe(rounded);
    expect(loser).toBe(-rounded);
    expect((loser as bigint) + (winner as bigint)).toBe(0n);
  });

  it("no rake on a preflop-only hand and centi-BB rounds to the nearest", () => {
    expect(h4.rakeWei).toBe(0n);
    expect(h1.rakeWei).toBe(0n);
    expect(extractFacts(h8)).toEqual([
      exp("h8", 0, { netWei: -1n, netCentiBb: -33n }),
      exp("h8", 1, { netWei: 1n, netCentiBb: 33n }),
    ]);
  });
});

describe("toPlayerStats over golden hands", () => {
  const sumFor = (player: string, hands: HandRecord[]) =>
    hands
      .flatMap(extractFacts)
      .filter((f) => f.player === player)
      .reduce(addFacts, emptySums());

  it("aggregates seat 0 (player A) across mixed big blinds", () => {
    const sums = sumFor(PA, [h1, h2, h5a, h5b, h6, h7, h8]);
    expect(sums.hands).toBe(7);
    expect(sums.netWei).toBe(334n);
    expect(sums.netCentiBb).toBe(302n);
    expect(toPlayerStats(sums)).toEqual({
      hands: 7,
      netWei: "334",
      bb100: 43.14,
      vpip: 0.7143,
      pfr: 0.4286,
      threeBet: null,
      cbet: 0,
      wtsd: 0.6,
      wsd: 1,
      wwsf: 0.6,
      af: null,
    });
  });

  it("computes af from a literal sums object and returns nulls for an empty one", () => {
    const sums = { ...emptySums(), hands: 10, aggPostflop: 7, callsPostflop: 3 };
    expect(toPlayerStats(sums).af).toBe(2.33);
    expect(toPlayerStats(emptySums())).toEqual({
      hands: 0, netWei: "0", bb100: null, vpip: null, pfr: null, threeBet: null,
      cbet: null, wtsd: null, wsd: null, wwsf: null, af: null,
    });
  });

  it("addFacts does not mutate its input", () => {
    const base = emptySums();
    const fact = extractFacts(h2)[0] as PlayerHandFacts;
    const next = addFacts(base, fact);
    expect(base.hands).toBe(0);
    expect(next.hands).toBe(1);
  });
});
