/**
 * Synthetic hand generator for dev seed data and property tests.
 * This is NOT a poker engine: no cards are dealt and winners are picked at random.
 * It only produces records that satisfy assertHandRecord. The real engine is PLAN phase 1.
 */
import type { HandAction, HandRecord, Street } from "./types";

export interface Rng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max], both inclusive. */
  int(min: number, max: number): number;
  chance(p: number): boolean;
}

/** mulberry32: a small deterministic PRNG. */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
  };
}

export interface GenerateHandOptions {
  handId: string;
  tableId: string;
  endedAt: Date;
  bigBlindWei: bigint;
  /** 2..9 players; seat i is players[i]. Seat 0 is the small blind, seat 1 the big blind. */
  players: `0x${string}`[];
  rakePercent?: number;
  rakeCapBb?: number;
}

const STREETS: Street[] = ["preflop", "flop", "turn", "river"];
const MAX_RAISES_PER_STREET = 4;
const SHOVE_CHANCE = 0.12;
const SPLIT_CHANCE = 0.15;

const minBig = (a: bigint, b: bigint): bigint => (a < b ? a : b);
const maxBig = (a: bigint, b: bigint): bigint => (a > b ? a : b);

export function generateHand(rng: Rng, opts: GenerateHandOptions): HandRecord {
  const { players, bigBlindWei: bb } = opts;
  const n = players.length;
  if (n < 2 || n > 9) throw new RangeError("generateHand needs 2..9 players");
  if (bb <= 0n) throw new RangeError("bigBlindWei must be positive");

  const sb = bb / 2n > 0n ? bb / 2n : bb;
  const unit = sb;
  const stack = players.map(() => bb * BigInt(rng.int(5, 150)));
  const committed: bigint[] = players.map(() => 0n);
  const folded: boolean[] = players.map(() => false);
  const allIn: boolean[] = players.map(() => false);
  const actions: HandAction[] = [];

  const liveCount = (): number => folded.filter((f) => !f).length;
  const canActCount = (): number => players.filter((_, i) => !folded[i] && !allIn[i]).length;

  const push = (street: Street, seat: number, type: HandAction["type"], amountWei: bigint, isAllIn = false): void => {
    committed[seat] = (committed[seat] ?? 0n) + amountWei;
    actions.push(isAllIn ? { street, seat, type, amountWei, allIn: true } : { street, seat, type, amountWei });
    if (isAllIn) allIn[seat] = true;
  };

  const runStreet = (street: Street): void => {
    const streetCommit: bigint[] = players.map(() => 0n);
    let currentBet = 0n;
    let raiseSize = bb;
    let raises = 0;
    let start = 0;
    if (street === "preflop") {
      push(street, 0, "postSmallBlind", sb);
      push(street, 1, "postBigBlind", bb);
      streetCommit[0] = sb;
      streetCommit[1] = bb;
      currentBet = bb;
      start = 2 % n;
    }
    const circularFrom = (first: number, skip: number): number[] =>
      Array.from({ length: n }, (_, i) => (first + i) % n).filter((s) => s !== skip);
    let queue = circularFrom(start, -1);

    while (queue.length > 0) {
      const seat = queue.shift() as number;
      if (folded[seat] || allIn[seat]) continue;
      if (liveCount() === 1) return;

      const remaining = (stack[seat] ?? 0n) - (committed[seat] ?? 0n);
      const toCall = currentBet - (streetCommit[seat] ?? 0n);
      const othersAbleToAct = players.some((_, i) => i !== seat && !folded[i] && !allIn[i]);
      const canRaise = othersAbleToAct && raises < MAX_RAISES_PER_STREET;
      const roll = rng.next();

      let kind: "fold" | "check" | "call" | "raise";
      if (toCall === 0n) kind = canRaise && roll < 0.3 ? "raise" : "check";
      else if (roll < 0.22) kind = "fold";
      else if (roll < 0.78 || !canRaise) kind = "call";
      else kind = "raise";

      if (kind === "fold") {
        push(street, seat, "fold", 0n);
        folded[seat] = true;
        continue;
      }
      if (kind === "check") {
        push(street, seat, "check", 0n);
        continue;
      }
      if (kind === "call") {
        const chips = minBig(toCall, remaining);
        push(street, seat, "call", chips, chips === remaining);
        streetCommit[seat] = (streetCommit[seat] ?? 0n) + chips;
        continue;
      }

      const raiseBy = maxBig(raiseSize, unit) * BigInt(rng.int(1, 3));
      let chips = currentBet + raiseBy - (streetCommit[seat] ?? 0n);
      if (rng.chance(SHOVE_CHANCE) || chips >= remaining) chips = remaining;
      const isAllIn = chips === remaining;
      const newTotal = (streetCommit[seat] ?? 0n) + chips;
      if (newTotal <= currentBet) {
        // Short stack cannot cover a raise, so the all-in is only a call.
        push(street, seat, "call", chips, isAllIn);
        streetCommit[seat] = newTotal;
        continue;
      }
      push(street, seat, currentBet === 0n ? "bet" : "raise", chips, isAllIn);
      streetCommit[seat] = newTotal;
      raiseSize = maxBig(raiseSize, newTotal - currentBet);
      currentBet = newTotal;
      raises += 1;
      queue = circularFrom(seat + 1, seat).filter((s) => !folded[s] && !allIn[s]);
    }
  };

  let lastStreetDealt: Street = "preflop";
  for (const [idx, street] of STREETS.entries()) {
    if (idx > 0) {
      if (liveCount() <= 1) break;
      lastStreetDealt = street;
    }
    if (idx === 0 || canActCount() >= 2) runStreet(street);
  }

  const liveSeats = players.map((_, i) => i).filter((i) => !folded[i]);
  const showdownSeats = liveSeats.length > 1 ? liveSeats : [];

  // Side pots: one layer per distinct live commitment; folded chips above the top layer join it.
  const levels = [...new Set(liveSeats.map((s) => committed[s] ?? 0n))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pots: { amount: bigint; eligible: number[] }[] = [];
  let prev = 0n;
  levels.forEach((level, idx) => {
    const isLast = idx === levels.length - 1;
    let amount = 0n;
    for (const c of committed) {
      const upper = isLast ? c : minBig(c, level);
      amount += upper - minBig(c, prev);
    }
    pots.push({ amount, eligible: liveSeats.filter((s) => (committed[s] ?? 0n) >= level) });
    prev = level;
  });

  const totalPot = committed.reduce((a, b) => a + b, 0n);
  const flopDealt = lastStreetDealt !== "preflop";
  const pct = BigInt(Math.round((opts.rakePercent ?? 5) * 100));
  const capBb = BigInt(Math.round((opts.rakeCapBb ?? 3) * 100));
  const rakeWei = flopDealt ? minBig((totalPot * pct) / 10000n, (bb * capBb) / 100n) : 0n;

  let rakeLeft = rakeWei;
  const collected: bigint[] = players.map(() => 0n);
  for (const pot of pots) {
    const taken = minBig(rakeLeft, pot.amount);
    rakeLeft -= taken;
    const payable = pot.amount - taken;
    const split = pot.eligible.length > 1 && rng.chance(SPLIT_CHANCE);
    const pool = [...pot.eligible];
    const winners: number[] = [];
    for (let k = split ? 2 : 1; k > 0; k--) {
      winners.push(pool.splice(rng.int(0, pool.length - 1), 1)[0] as number);
    }
    winners.sort((a, b) => a - b);
    const share = payable / BigInt(winners.length);
    const odd = payable - share * BigInt(winners.length);
    winners.forEach((w, i) => {
      collected[w] = (collected[w] ?? 0n) + share + (i === 0 ? odd : 0n);
    });
  }

  return {
    handId: opts.handId,
    tableId: opts.tableId,
    endedAt: opts.endedAt,
    bigBlindWei: bb,
    lastStreetDealt,
    seats: players.map((player, seat) => ({ seat, player })),
    actions,
    showdownSeats,
    results: players.map((_, seat) => ({
      seat,
      committedWei: committed[seat] ?? 0n,
      collectedWei: collected[seat] ?? 0n,
    })),
    rakeWei,
  };
}
