import { z } from "zod";
import type { HandRecord, Street } from "./types";

export class HandRecordError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = "HandRecordError";
    this.code = code;
  }
}

const STREET_ORDER: Record<Street, number> = { preflop: 0, flop: 1, turn: 2, river: 3 };

function fail(code: string, message: string): never {
  throw new HandRecordError(code, message);
}

/** Throws HandRecordError when a record is malformed or does not conserve chips. */
export function assertHandRecord(h: HandRecord): void {
  if (h.seats.length === 0) fail("EMPTY_SEATS", "hand has no seats");
  const seatNumbers = new Set<number>();
  const players = new Set<string>();
  for (const s of h.seats) {
    if (seatNumbers.has(s.seat)) fail("DUPLICATE_SEAT", `seat ${s.seat} listed twice`);
    seatNumbers.add(s.seat);
    if (players.has(s.player)) fail("DUPLICATE_PLAYER", `player ${s.player} seated twice`);
    players.add(s.player);
  }
  if (h.bigBlindWei <= 0n) fail("BAD_BIG_BLIND", "bigBlindWei must be positive");
  if (h.rakeWei < 0n) fail("NEGATIVE_RAKE", "rakeWei is negative");
  for (const a of h.actions) {
    if (a.amountWei < 0n) fail("NEGATIVE_AMOUNT", `negative action amount for seat ${a.seat}`);
  }
  for (const r of h.results) {
    if (r.committedWei < 0n || r.collectedWei < 0n) {
      fail("NEGATIVE_AMOUNT", `negative result amount for seat ${r.seat}`);
    }
  }
  for (const a of h.actions) {
    if (!seatNumbers.has(a.seat)) fail("UNKNOWN_SEAT", `action by unknown seat ${a.seat}`);
  }
  for (const s of h.showdownSeats) {
    if (!seatNumbers.has(s)) fail("UNKNOWN_SEAT", `showdown seat ${s} not in hand`);
  }
  for (const r of h.results) {
    if (!seatNumbers.has(r.seat)) fail("UNKNOWN_SEAT", `result for unknown seat ${r.seat}`);
  }
  const resultSeats = new Set(h.results.map((r) => r.seat));
  if (h.results.length !== h.seats.length || resultSeats.size !== h.seats.length) {
    fail("RESULT_COUNT", "results must hold exactly one entry per seat");
  }

  const folded = new Set<number>();
  for (const a of h.actions) {
    if ((a.type === "fold" || a.type === "check") && a.amountWei !== 0n) {
      fail("NONZERO_FOLD_CHECK", `${a.type} by seat ${a.seat} has a non-zero amount`);
    }
    if (STREET_ORDER[a.street] > STREET_ORDER[h.lastStreetDealt]) {
      fail("STREET_NOT_DEALT", `action on ${a.street} after last dealt street ${h.lastStreetDealt}`);
    }
    if (folded.has(a.seat)) fail("ACTION_AFTER_FOLD", `seat ${a.seat} acted after folding`);
    if (a.type === "fold") folded.add(a.seat);
  }

  let totalCommitted = 0n;
  let totalCollected = 0n;
  for (const r of h.results) {
    const actionSum = h.actions
      .filter((a) => a.seat === r.seat)
      .reduce((sum, a) => sum + a.amountWei, 0n);
    if (actionSum !== r.committedWei) {
      fail("COMMITTED_MISMATCH", `seat ${r.seat} committed ${r.committedWei} but actions sum to ${actionSum}`);
    }
    totalCommitted += r.committedWei;
    totalCollected += r.collectedWei;
  }
  // Money invariant: every chip put in is either paid out or taken as rake.
  if (totalCollected + h.rakeWei !== totalCommitted) {
    fail(
      "CHIPS_NOT_CONSERVED",
      `collected ${totalCollected} + rake ${h.rakeWei} != committed ${totalCommitted}`,
    );
  }
}

const amountString = z.string().regex(/^\d+$/);
const street = z.enum(["preflop", "flop", "turn", "river"]);
const address = z.string().regex(/^0x[0-9a-f]{40}$/).transform((v) => v as `0x${string}`);

/**
 * Parses a JSON-shaped hand record (amounts as decimal strings, endedAt as ISO string)
 * into a HandRecord. It checks shape only; call assertHandRecord for the money rules.
 */
export const handRecordSchema = z
  .object({
    handId: z.string(),
    tableId: z.string(),
    endedAt: z.iso.datetime({ offset: true }),
    bigBlindWei: amountString,
    lastStreetDealt: street,
    seats: z.array(z.object({ seat: z.number().int(), player: address })),
    actions: z.array(
      z.object({
        street,
        seat: z.number().int(),
        type: z.enum(["postSmallBlind", "postBigBlind", "fold", "check", "call", "bet", "raise"]),
        amountWei: amountString,
        allIn: z.boolean().optional(),
      }),
    ),
    showdownSeats: z.array(z.number().int()),
    results: z.array(
      z.object({ seat: z.number().int(), committedWei: amountString, collectedWei: amountString }),
    ),
    rakeWei: amountString,
  })
  .transform(
    (r): HandRecord => ({
      ...r,
      endedAt: new Date(r.endedAt),
      bigBlindWei: BigInt(r.bigBlindWei),
      actions: r.actions.map((a) => ({ ...a, amountWei: BigInt(a.amountWei) })),
      results: r.results.map((x) => ({
        ...x,
        committedWei: BigInt(x.committedWei),
        collectedWei: BigInt(x.collectedWei),
      })),
      rakeWei: BigInt(r.rakeWei),
    }),
  );
