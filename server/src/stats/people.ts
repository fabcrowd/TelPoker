// The chips of one settled hand that moved between people, for the leaderboard (PLAN 3.11). Chips won from a house bot
// or lost to one count nothing.
import { rank7 } from "@telcoinpoker/shared";
import type { HandRecord } from "./types";

export interface PeopleNet {
  /** What the player took from other people minus what other people took from them. */
  netWei: bigint;
  netCentiBb: bigint;
  /** True when another person was dealt in. */
  withPeople: boolean;
}

type Cards = { board?: readonly number[]; holes?: ReadonlyMap<number, readonly [number, number]> };

interface Seat {
  seat: number;
  bot: boolean;
  committed: bigint;
  collected: bigint;
}

/** One pot layer: what each contributor paid into it, and who of the live seats won it. */
interface Layer {
  paid: bigint;
  payers: Seat[];
  winners: Seat[];
}

/** An exact fraction with a positive denominator. */
type Frac = readonly [bigint, bigint];

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));

function add([a, b]: Frac, c: bigint, d: bigint): Frac {
  const n = a * d + c * b;
  const m = b * d;
  const g = gcd(n, m);
  return [n / g, m / g];
}

/** The layers by the distinct committed levels, or null when the winners cannot be told from what is stored. */
function layersOf(h: HandRecord & Cards, seats: Seat[]): Layer[] | null {
  // With no showdown one seat was left, and it is the one that collected.
  const live = seats.filter((s) => (h.showdownSeats.length > 1 ? h.showdownSeats.includes(s.seat) : s.collected > 0n));
  let score = (_: Seat): number => 0;
  if (live.length > 1) {
    const board = h.board;
    if (board?.length !== 5 || live.some((s) => !h.holes?.has(s.seat))) return null;
    const scores = new Map(live.map((s) => [s.seat, rank7([...h.holes!.get(s.seat)!, ...board])]));
    score = (s) => scores.get(s.seat)!;
  }
  const levels = [...new Set(seats.map((s) => s.committed).filter((c) => c > 0n))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const layers: Layer[] = [];
  let winners: Seat[] = [];
  let prev = 0n;
  for (const level of levels) {
    const eligible = live.filter((s) => s.committed >= level);
    // Chips of folded seats above every live one go to the winners of the layer below.
    if (eligible.length > 0) {
      const best = Math.max(...eligible.map(score));
      winners = eligible.filter((s) => score(s) === best);
    }
    if (winners.length === 0) return null;
    layers.push({ paid: level - prev, payers: seats.filter((s) => s.committed >= level), winners });
    prev = level;
  }
  return layers;
}

/**
 * Each layer's winners take an equal part of every contribution. Rake comes out of the pot, so what a winner takes is
 * scaled by what the winner collected over what those parts add up to. Null when the two do not fit together.
 */
function byLayers(seats: Seat[], layers: Layer[]): Map<number, Frac> | null {
  const gross = new Map<number, Frac>(seats.map((s) => [s.seat, [0n, 1n]]));
  for (const l of layers) {
    for (const w of l.winners) gross.set(w.seat, add(gross.get(w.seat)!, l.paid * BigInt(l.payers.length), BigInt(l.winners.length)));
  }
  for (const s of seats) {
    const [n, d] = gross.get(s.seat)!;
    // A winner may collect a few odd wei more than the equal parts, never more than that.
    if ((n === 0n && s.collected > 0n) || s.collected * d > n + BigInt(seats.length) * d) return null;
  }
  const net = new Map<number, Frac>(seats.map((s) => [s.seat, [0n, 1n]]));
  const move = (s: Seat, n: bigint, d: bigint): void => void net.set(s.seat, add(net.get(s.seat)!, n, d));
  for (const l of layers) {
    const k = BigInt(l.winners.length);
    for (const w of l.winners) {
      const [grossN, grossD] = gross.get(w.seat)!;
      const kept = w.collected * grossD;
      const others = l.payers.filter((p) => p !== w);
      for (const p of others) {
        if (w.bot || p.bot) continue;
        move(w, l.paid * kept, k * grossN);
        move(p, -l.paid, k);
      }
      // The rake on the winner's own chips, in the proportion of the other contributors who are people.
      // A winner of chips from a layer it did not pay into (folded seats above it) has none of its own there.
      if (w.bot || !l.payers.includes(w)) continue;
      const people = others.length === 0 ? 1n : BigInt(others.filter((p) => !p.bot).length);
      move(w, -l.paid * (grossN - kept) * people, k * grossN * BigInt(others.length || 1));
    }
  }
  return net;
}

/** Without the cards: the people who won share in what people lost, and the people who lost in what people won. */
function byNets(seats: Seat[]): Map<number, Frac> {
  const nets = seats.map((s) => ({ ...s, net: s.collected - s.committed }));
  const sum = (list: typeof nets): bigint => list.reduce((n, s) => n + s.net, 0n);
  const winners = nets.filter((s) => s.net > 0n);
  const losers = nets.filter((s) => s.net < 0n);
  const won = sum(winners);
  const lost = -sum(losers);
  const peopleWon = sum(winners.filter((s) => !s.bot));
  const peopleLost = -sum(losers.filter((s) => !s.bot));
  const noBots = seats.every((s) => !s.bot);
  return new Map(
    nets.map((s): [number, Frac] => {
      if (s.net > 0n) return [s.seat, [s.net * peopleLost, lost]];
      if (s.net < 0n && won > 0n) return [s.seat, [s.net * peopleWon, won]];
      // Nobody won anything, so the loss is rake alone.
      return [s.seat, [noBots ? s.net : 0n, 1n]];
    }),
  );
}

/** By seat in the order of `h.seats`; null for a house bot. `bots` holds lower-case addresses. The uncalled bet must be out. */
export function peopleNets(h: HandRecord & Cards, bots: ReadonlySet<string>): (PeopleNet | null)[] {
  const seats = h.seats.map((s): Seat => {
    const result = h.results.find((r) => r.seat === s.seat);
    return { seat: s.seat, bot: bots.has(s.player.toLowerCase()), committed: result?.committedWei ?? 0n, collected: result?.collectedWei ?? 0n };
  });
  const layers = layersOf(h, seats);
  const nets = (layers && byLayers(seats, layers)) ?? byNets(seats);
  const people = seats.filter((s) => !s.bot).length;
  return seats.map((s) => {
    if (s.bot) return null;
    const [n, d] = nets.get(s.seat)!;
    // bigint division rounds toward zero.
    return { netWei: n / d, netCentiBb: (n * 100n) / (d * h.bigBlindWei), withPeople: people > 1 };
  });
}
