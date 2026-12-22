/** Pot odds as a percent with one decimal: what the call is as a share of the pot after calling (400 into 1,850 is 17.8%). Wei in, text out. */
export function potOddsPercent(call: bigint, pot: bigint): string | null {
  if (call <= 0n) return null;
  const tenths = (call * 1000n) / (pot + call);
  return `${tenths / 10n}.${tenths % 10n}%`;
}
