// Taking a house bot's seat at a full table (PLAN 3.12 "Taking a bot's seat"): what the table state says about it, and the
// chosen buy-in, which is kept so that a reload during the hand does not lose it.
import type { PublicTableState, SeatHoldView } from "@telcoinpoker/shared";

/** The bot seats that can be asked for: only at a table with no free seat, on a table service that takes claims. */
export function takeableSeats(state: PublicTableState | null, heldForOthers: readonly number[]): number[] {
  const claims = state?.claims;
  if (state === null || claims === undefined) return [];
  const free = (i: number): boolean => !state.seats.some((s) => s.seat === i) && !state.pending.some((p) => p.kind === "buyIn" && p.seat === i) && !heldForOthers.includes(i);
  if (Array.from({ length: state.rules.maxSeats }, (_, i) => i).some(free)) return [];
  return state.seats.filter((s) => s.bot && !claims.some((c) => c.seat === s.seat)).map((s) => s.seat);
}

/** The bot seat I asked for and wait for, or null. */
export function myClaim(state: PublicTableState | null, username: string | null): number | null {
  if (username === null) return null;
  return state?.claims?.find((c) => c.username === username)?.seat ?? null;
}

/** The seat held for me after a claim: the bot's, or one that came free while I waited. */
export function myClaimHold(state: PublicTableState | null, username: string | null, nowMs: number): SeatHoldView | null {
  if (username === null) return null;
  return state?.holds?.find((h) => h.claim === true && h.username === username && h.untilMs > nowMs) ?? null;
}

// Per table and account, not per seat: the hold may name another seat than the one claimed.
const storageKey = (tableId: number, owner: string): string => `tp-seat-claim:${tableId}:${owner.toLowerCase()}`;

export function readClaimAmount(tableId: number, owner: string): bigint | null {
  try {
    const stored = sessionStorage.getItem(storageKey(tableId, owner));
    return stored !== null && /^\d+$/.test(stored) ? BigInt(stored) : null;
  } catch {
    return null;
  }
}

export function rememberClaimAmount(tableId: number, owner: string, wei: bigint): void {
  try {
    sessionStorage.setItem(storageKey(tableId, owner), wei.toString());
  } catch {
    // Without storage the page asks for the amount again when the seat is held.
  }
}

export function forgetClaimAmount(tableId: number, owner: string): void {
  try {
    sessionStorage.removeItem(storageKey(tableId, owner));
  } catch {
    // Nothing was kept.
  }
}
