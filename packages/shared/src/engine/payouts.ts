// Pot rules of PLAN 3.12: uncalled bet, layered pots, rake, remainder to the lowest position.
import { BPS_DENOMINATOR, IllegalActionError } from "./types.js";

export interface PayoutInput {
  readonly committed: readonly bigint[];
  readonly folded: readonly boolean[];
  /** Higher wins. Only unfolded positions are read. */
  readonly scores: readonly number[];
  readonly rakeBps: number;
  readonly rakeCap: bigint;
  readonly flopDealt: boolean;
}

export interface PayoutResult {
  readonly payouts: readonly bigint[];
  readonly rake: bigint;
  readonly uncalled: bigint;
  /**
   * Each contested pot after rake, in award order (main pot first). Winner amounts include the
   * remainder. Uncalled chips are in `payouts` and `uncalled` only, never in a pot entry.
   */
  readonly pots: readonly PotAward[];
}

export interface PotAward {
  readonly amount: bigint;
  readonly winners: readonly { readonly pos: number; readonly amount: bigint }[];
}

interface Pot {
  amount: bigint;
  readonly eligible: readonly number[];
}

export function foldedFromMask(mask: number, seats: number): boolean[] {
  return Array.from({ length: seats }, (_, i) => ((mask >> i) & 1) === 1);
}

export function foldedToMask(folded: readonly boolean[]): number {
  return folded.reduce((mask, f, i) => (f ? mask | (1 << i) : mask), 0);
}

function bad(message: string): IllegalActionError {
  return new IllegalActionError("bad-config", message);
}

/** Highest commitment (lowest position on a tie) and the part above the runner-up. */
function findUncalled(committed: readonly bigint[]): { top: number; uncalled: bigint } {
  let top = 0;
  for (let i = 1; i < committed.length; i++) {
    if ((committed[i] as bigint) > (committed[top] as bigint)) top = i;
  }
  let second = 0n;
  for (let i = 0; i < committed.length; i++) {
    if (i !== top && (committed[i] as bigint) > second) second = committed[i] as bigint;
  }
  return { top, uncalled: (committed[top] as bigint) - second };
}

function buildPots(eff: readonly bigint[], folded: readonly boolean[]): Pot[] {
  const levels = [...new Set(eff.filter((c) => c > 0n))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pots: Pot[] = [];
  let carry = 0n;
  let prev = 0n;
  for (const level of levels) {
    const payers = eff.map((c, i) => (c >= level ? i : -1)).filter((i) => i >= 0);
    const amount = (level - prev) * BigInt(payers.length) + carry;
    carry = 0n;
    prev = level;
    const eligible = payers.filter((i) => !folded[i]);
    if (eligible.length > 0) {
      pots.push({ amount, eligible });
    } else if (pots.length > 0) {
      (pots[pots.length - 1] as Pot).amount += amount;
    } else {
      carry = amount;
    }
  }
  if (carry > 0n) throw bad("no unfolded seat paid into any pot");
  return pots;
}

function takeRake(pots: Pot[], rake: bigint): void {
  let left = rake;
  for (const pot of pots) {
    const take = left < pot.amount ? left : pot.amount;
    pot.amount -= take;
    left -= take;
    if (left === 0n) return;
  }
}

function award(pot: Pot, scores: readonly number[], payouts: bigint[]): PotAward {
  let best = -Infinity;
  for (const i of pot.eligible) best = Math.max(best, scores[i] as number);
  const winners = pot.eligible.filter((i) => scores[i] === best);
  const count = BigInt(winners.length);
  const share = pot.amount / count;
  const remainder = pot.amount - share * count;
  const won = winners.map((pos, k) => ({ pos, amount: share + (k === 0 ? remainder : 0n) }));
  for (const w of won) payouts[w.pos] = (payouts[w.pos] as bigint) + w.amount;
  return { amount: pot.amount, winners: won };
}

export function computePayouts(input: PayoutInput): PayoutResult {
  const { committed, folded, scores } = input;
  const n = committed.length;
  if (n < 1 || folded.length !== n || scores.length !== n) throw bad("array lengths differ");
  if (folded.every(Boolean)) throw bad("every seat has folded");
  if (committed.some((c) => c < 0n)) throw bad("negative commitment");

  const payouts = new Array<bigint>(n).fill(0n);
  const { top, uncalled } = findUncalled(committed);
  const eff = committed.map((c, i) => (i === top ? c - uncalled : c));
  payouts[top] = uncalled;

  const contested = eff.reduce((sum, c) => sum + c, 0n);
  const raw = (contested * BigInt(input.rakeBps)) / BPS_DENOMINATOR;
  const rake = input.flopDealt ? (raw < input.rakeCap ? raw : input.rakeCap) : 0n;

  const pots = buildPots(eff, folded);
  takeRake(pots, rake);
  const awards = pots.map((pot) => award(pot, scores, payouts));
  return { payouts, rake, uncalled, pots: awards };
}
