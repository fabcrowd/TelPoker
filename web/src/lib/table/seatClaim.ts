// Taking a house bot's seat at a full table (PLAN 3.12 "Taking a bot's seat"): what the table state says about it, and the
// chosen buy-in, which is kept so that a reload during the hand does not lose it. It is kept with the id of the claim it was
// chosen for, so that it never pays for another claim, such as one made later in another tab.
import type { PublicTableState, SeatClaimView, SeatHoldView } from "@telcoinpoker/shared";

/** The bot seats that can be asked for: only at a table with no free seat, on a table service that takes claims. */
export function takeableSeats(state: PublicTableState | null, heldForOthers: readonly number[]): number[] {
  const claims = state?.claims;
  if (state === null || claims === undefined) return [];
  const free = (i: number): boolean => !state.seats.some((s) => s.seat === i) && !state.pending.some((p) => p.kind === "buyIn" && p.seat === i) && !heldForOthers.includes(i);
  if (Array.from({ length: state.rules.maxSeats }, (_, i) => i).some(free)) return [];
  return state.seats.filter((s) => s.bot && !claims.some((c) => c.seat === s.seat)).map((s) => s.seat);
}

/** My claim of a bot's seat that the table still lists, or null. */
export function myClaim(state: PublicTableState | null, username: string | null): SeatClaimView | null {
  if (username === null) return null;
  return state?.claims?.find((c) => c.username === username) ?? null;
}

/** The seat held for me after a claim: the bot's, or one that came free while I waited. */
export function myClaimHold(state: PublicTableState | null, username: string | null, nowMs: number): SeatHoldView | null {
  if (username === null) return null;
  return state?.holds?.find((h) => h.claim === true && h.username === username && h.untilMs > nowMs) ?? null;
}

// Per table and account, not per seat: the hold may name another seat than the one claimed.
const storageKey = (tableId: number, owner: string): string => `tp-seat-claim:${tableId}:${owner.toLowerCase()}`;

/** A name for one claim. `randomUUID` is missing on a page served over plain http; the id need not be hard to guess. */
export function newClaimId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export interface KeptClaim {
  wei: bigint;
  claimId: string;
}

/** Anything else under the key, such as the bare amount an older page kept, names no claim: it is removed, never spent. */
export function readClaim(tableId: number, owner: string): KeptClaim | null {
  try {
    const stored = sessionStorage.getItem(storageKey(tableId, owner));
    if (stored === null) return null;
    const kept = parseClaim(stored);
    if (kept === null) sessionStorage.removeItem(storageKey(tableId, owner));
    return kept;
  } catch {
    return null;
  }
}

function parseClaim(stored: string): KeptClaim | null {
  try {
    const { amountWei, claimId } = (JSON.parse(stored) ?? {}) as { amountWei?: unknown; claimId?: unknown };
    return typeof amountWei === "string" && /^\d+$/.test(amountWei) && typeof claimId === "string" ? { wei: BigInt(amountWei), claimId } : null;
  } catch {
    return null;
  }
}

export function rememberClaim(tableId: number, owner: string, wei: bigint, claimId: string): void {
  try {
    sessionStorage.setItem(storageKey(tableId, owner), JSON.stringify({ amountWei: wei.toString(), claimId }));
  } catch {
    // Without storage the page asks for the amount again when the seat is held.
  }
}

export function forgetClaim(tableId: number, owner: string): void {
  try {
    sessionStorage.removeItem(storageKey(tableId, owner));
  } catch {
    // Nothing was kept.
  }
}
