// What the raise button says about an amount. Every amount is wei; `to` is a raise-to (the seat's total on the street).
import type { SizingContext } from "./sizing";

/**
 * A raise as a share of the pot, the way players count it: the chips over the bet to match, against the pot after the call.
 * A raise to 1,525 over a bet of 400 into 1,850 is 1,125 of 2,250, so 50. Rounded to the nearest percent.
 */
export function raisePotPercent(to: bigint, c: Pick<SizingContext, "pot" | "betToMatch" | "myStreetBet">): number | null {
  const toCall = c.betToMatch > c.myStreetBet ? c.betToMatch - c.myStreetBet : 0n;
  const base = c.pot + toCall;
  if (c.pot <= 0n || to < c.betToMatch) return null;
  return Number(((to - c.betToMatch) * 200n + base) / (2n * base));
}

/** True when there is a bet on the street to raise; false when the first chips in are a bet. */
export const isOpenBet = (betToMatch: bigint): boolean => betToMatch > 0n;

/** The legal maximum is always the seat's whole stack. */
export const isAllIn = (to: bigint, max: bigint): boolean => to >= max;
