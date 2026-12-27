import type { PlayerHandFacts, PlayerStats, StatSums } from "./types";

export function emptySums(): StatSums {
  return {
    hands: 0,
    vpip: 0,
    pfr: 0,
    threeBetOpp: 0,
    threeBet: 0,
    cbetOpp: 0,
    cbet: 0,
    aggPostflop: 0,
    callsPostflop: 0,
    sawFlop: 0,
    wentToShowdown: 0,
    wonAtShowdown: 0,
    wonWhenSawFlop: 0,
    netWei: 0n,
    netCentiBb: 0n,
  };
}

const n = (b: boolean): number => (b ? 1 : 0);

export function addFacts(sums: StatSums, f: PlayerHandFacts): StatSums {
  return {
    hands: sums.hands + 1,
    vpip: sums.vpip + n(f.vpip),
    pfr: sums.pfr + n(f.pfr),
    threeBetOpp: sums.threeBetOpp + n(f.threeBetOpp),
    threeBet: sums.threeBet + n(f.threeBet),
    cbetOpp: sums.cbetOpp + n(f.cbetOpp),
    cbet: sums.cbet + n(f.cbet),
    aggPostflop: sums.aggPostflop + f.aggPostflop,
    callsPostflop: sums.callsPostflop + f.callsPostflop,
    sawFlop: sums.sawFlop + n(f.sawFlop),
    wentToShowdown: sums.wentToShowdown + n(f.wentToShowdown),
    wonAtShowdown: sums.wonAtShowdown + n(f.wonAtShowdown),
    wonWhenSawFlop: sums.wonWhenSawFlop + n(f.wonWhenSawFlop),
    netWei: sums.netWei + f.netWei,
    netCentiBb: sums.netCentiBb + f.netCentiBb,
  };
}

function round(x: number, places: number): number {
  const m = 10 ** places;
  return Math.round(x * m) / m;
}

function ratio(num: number, den: number, places = 4): number | null {
  return den === 0 ? null : round(num / den, places);
}

/** Cash games only: mixed stakes are normalised per hand through that hand's big blind. */
export function toPlayerStats(s: StatSums): PlayerStats {
  return {
    hands: s.hands,
    netWei: s.netWei.toString(),
    // Sum of centi-BB over hands / hands = big blinds per 100 hands.
    bb100: (s.bbHands ?? s.hands) === 0 ? null : round(Number(s.netCentiBb) / (s.bbHands ?? s.hands), 2),
    vpip: ratio(s.vpip, s.hands),
    pfr: ratio(s.pfr, s.hands),
    threeBet: ratio(s.threeBet, s.threeBetOpp),
    cbet: ratio(s.cbet, s.cbetOpp),
    wtsd: ratio(s.wentToShowdown, s.sawFlop),
    wsd: ratio(s.wonAtShowdown, s.wentToShowdown),
    wwsf: ratio(s.wonWhenSawFlop, s.sawFlop),
    af: ratio(s.aggPostflop, s.callsPostflop, 2),
  };
}
