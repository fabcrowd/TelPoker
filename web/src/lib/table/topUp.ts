// The decisions behind "Top up" after a bust: the table service holds the freed seat, and topping up is a buy-in into it.
import { parseWeiString, type PublicTableState, type SeatHoldView, type TableRulesView } from "@telcoinpoker/shared";

const AMOUNT_KEY = "tp-buy-in-";

/** The seat held for me that I can still buy into: not over, not taken back by a seat or a request of mine. A seat held because I took a bot's seat is no bust. */
export function myHold(state: PublicTableState | null, username: string | null, nowMs: number): SeatHoldView | null {
  if (state === null || username === null) return null;
  if (state.seats.some((s) => s.username === username) || state.pending.some((p) => p.kind === "buyIn" && p.username === username)) return null;
  return state.holds?.find((h) => h.username === username && h.claim !== true && h.untilMs > nowMs) ?? null;
}

/** The free seats kept for other players: they are not offered. */
export function heldForOthers(state: PublicTableState | null, username: string | null): number[] {
  return state?.holds?.filter((h) => h.username !== username).map((h) => h.seat) ?? [];
}

/** "1:00", "0:07": the time left, never below zero. */
export function clockText(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A stored amount in wei, kept inside the table's range. Anything unreadable or too small is the smallest buy-in. */
export function clampBuyIn(stored: string | null, rules: Pick<TableRulesView, "minBuyIn" | "maxBuyIn">): bigint {
  const min = parseWeiString(rules.minBuyIn);
  const max = parseWeiString(rules.maxBuyIn);
  if (stored === null || !/^\d+$/.test(stored)) return min;
  const wei = BigInt(stored);
  if (wei < min) return min;
  return wei > max ? max : wei;
}

export function readBuyIn(tableId: number): string | null {
  try {
    return localStorage.getItem(`${AMOUNT_KEY}${tableId}`);
  } catch {
    return null;
  }
}

export function rememberBuyIn(tableId: number, wei: bigint): void {
  try {
    localStorage.setItem(`${AMOUNT_KEY}${tableId}`, wei.toString());
  } catch {
    // Storage can be full or closed to the page; the amount is only a convenience.
  }
}
