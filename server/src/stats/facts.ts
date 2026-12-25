/**
 * Per-player facts from one settled hand. Definitions (implemented exactly):
 *
 * - VPIP: at least one preflop call, bet or raise. Posting blinds never counts; a big blind
 *   who only checks does not count; a small blind who completes (calls) counts.
 * - PFR: at least one preflop raise.
 * - 3-bet opportunity: at some preflop action by this player, exactly one raise had been made
 *   before it, by another player (callers/limpers in between are fine, so squeezes count and a
 *   limper facing a single raise counts). 3-bet: that action was a raise. At most once per hand.
 * - C-bet opportunity: the player made the last preflop raise, the flop was dealt, the player
 *   was not all-in preflop, and the player's first flop action came with no flop bet before it.
 *   C-bet: that first flop action was a bet.
 * - aggPostflop: bets plus raises on flop/turn/river. callsPostflop: calls on flop/turn/river.
 * - sawFlop: did not fold preflop and lastStreetDealt is flop, turn or river.
 * - wentToShowdown: seat is in showdownSeats. wonAtShowdown: wentToShowdown and collected > 0.
 *   wonWhenSawFlop: sawFlop and collected > 0.
 * - netWei = collected - committed (after rake). netCentiBb = netWei * 100 / bigBlind.
 */
import type { HandAction, HandRecord, PlayerHandFacts } from "./types";
import { assertHandRecord } from "./validate";

const POSTFLOP = new Set(["flop", "turn", "river"]);

/** n / d to the nearest integer, ties away from zero. d must be positive. */
function divRound(n: bigint, d: bigint): bigint {
  const rem = n % d;
  const twiceRem = 2n * (rem < 0n ? -rem : rem);
  return n / d + (twiceRem >= d ? (n < 0n ? -1n : 1n) : 0n);
}

export function extractFacts(h: HandRecord): PlayerHandFacts[] {
  assertHandRecord(h);

  const preflop = h.actions.filter((a) => a.street === "preflop");
  const flop = h.actions.filter((a) => a.street === "flop");
  const lastPreflopRaise = [...preflop].reverse().find((a) => a.type === "raise");
  const flopDealt = h.lastStreetDealt !== "preflop";

  return [...h.seats]
    .sort((a, b) => a.seat - b.seat)
    .map((s) => {
      const mine = (list: HandAction[]) => list.filter((a) => a.seat === s.seat);
      const myPreflop = mine(preflop);

      const vpip = myPreflop.some((a) => a.type === "call" || a.type === "bet" || a.type === "raise");
      const pfr = myPreflop.some((a) => a.type === "raise");

      let threeBetOpp = false;
      let threeBet = false;
      let raisesSoFar = 0;
      let lastRaiser = -1;
      for (const a of preflop) {
        if (a.seat === s.seat && raisesSoFar === 1 && lastRaiser !== s.seat) {
          threeBetOpp = true;
          if (a.type === "raise") threeBet = true;
        }
        if (a.type === "raise") {
          raisesSoFar += 1;
          lastRaiser = a.seat;
        }
      }

      const foldedPreflop = myPreflop.some((a) => a.type === "fold");
      const sawFlop = !foldedPreflop && flopDealt;

      let cbetOpp = false;
      let cbet = false;
      const allInPreflop = myPreflop.some((a) => a.allIn === true);
      if (flopDealt && lastPreflopRaise?.seat === s.seat && !allInPreflop) {
        const firstIdx = flop.findIndex((a) => a.seat === s.seat);
        if (firstIdx >= 0) {
          const betBefore = flop.slice(0, firstIdx).some((a) => a.type === "bet" || a.type === "raise");
          if (!betBefore) {
            cbetOpp = true;
            cbet = flop[firstIdx]?.type === "bet";
          }
        }
      }

      const postflop = mine(h.actions).filter((a) => POSTFLOP.has(a.street));
      const aggPostflop = postflop.filter((a) => a.type === "bet" || a.type === "raise").length;
      const callsPostflop = postflop.filter((a) => a.type === "call").length;

      const result = h.results.find((r) => r.seat === s.seat);
      const committed = result?.committedWei ?? 0n;
      const collected = result?.collectedWei ?? 0n;
      const wentToShowdown = h.showdownSeats.includes(s.seat);
      const netWei = collected - committed;

      return {
        handId: h.handId,
        player: s.player,
        endedAt: h.endedAt,
        vpip,
        pfr,
        threeBetOpp,
        threeBet,
        cbetOpp,
        cbet,
        aggPostflop,
        callsPostflop,
        sawFlop,
        wentToShowdown,
        wonAtShowdown: wentToShowdown && collected > 0n,
        wonWhenSawFlop: sawFlop && collected > 0n,
        netWei,
        // Rounded, not truncated: truncation would bias every summed BB/100 toward zero.
        netCentiBb: divRound(netWei * 100n, h.bigBlindWei),
      };
    });
}
