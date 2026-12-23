/** What a call can win: from each seat (my own included, folded ones too) no more than I will have put in the hand after calling. */
export function winnableWei(seats: readonly { seat: number; committed: string }[], mySeat: number, call: bigint): bigint {
  const mine = BigInt(seats.find((s) => s.seat === mySeat)?.committed ?? "0") + call;
  return seats.reduce((sum, s) => sum + (BigInt(s.committed) < mine ? BigInt(s.committed) : mine), 0n);
}

/** Pot odds as a percent with one decimal: what the call is as a share of the pot after calling (400 into 1,850 is 17.8%). Wei in, text out. */
export function potOddsPercent(call: bigint, pot: bigint): string | null {
  if (call <= 0n) return null;
  const tenths = (call * 1000n) / (pot + call);
  return `${tenths / 10n}.${tenths % 10n}%`;
}
