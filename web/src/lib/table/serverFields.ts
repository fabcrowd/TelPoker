import type { HandResultView, PublicHandView } from "@telcoinpoker/shared";

// Optional, additive server fields (the server builder is adding them; the shared types may not carry them yet).
// Read them only through these guards, so a server without them keeps the page on its state-diff fallback.

export type ServerActionKind = "smallBlind" | "bigBlind" | "fold" | "check" | "call" | "bet" | "raise" | "allIn" | "timeoutFold";

export interface ServerAction {
  seq: number;
  seat: number;
  street: number;
  kind: ServerActionKind;
  /** Decimal wei: chips this action added. */
  amount: string;
  /** Decimal wei: the seat's street total after it. */
  to: string;
}

export interface ServerPot {
  amount: string;
  winners: Array<{ seat: number; amount: string }>;
}

const KINDS: readonly string[] = ["smallBlind", "bigBlind", "fold", "check", "call", "bet", "raise", "allIn", "timeoutFold"];
const wei = (v: unknown): v is string => typeof v === "string" && /^\d+$/.test(v);
const int = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

function isAction(v: unknown): v is ServerAction {
  if (typeof v !== "object" || v === null) return false;
  const a = v as Record<string, unknown>;
  return typeof a.seq === "number" && Number.isInteger(a.seq) && int(a.seat) && int(a.street) && typeof a.kind === "string" && KINDS.includes(a.kind) && wei(a.amount) && wei(a.to);
}

/** The hand's confirmed actions, or null when the server does not send them (or sends something malformed). */
export function readActions(hand: PublicHandView): ServerAction[] | null {
  const raw = (hand as unknown as { actions?: unknown }).actions;
  if (!Array.isArray(raw) || !raw.every(isAction)) return null;
  return [...raw].sort((a, b) => a.seq - b.seq);
}

const winnerSeats = (pot: ServerPot): string => pot.winners.map((w) => w.seat).sort((a, b) => a - b).join(",");

/**
 * The engine makes a pot per distinct amount put in, also when only a folded seat put in the smaller one, so two neighbours
 * can be one pot to a player. Shown as one when the same seats won them. Display only: no seat's sum changes.
 */
function mergePots(pots: readonly ServerPot[]): ServerPot[] {
  const out: ServerPot[] = [];
  for (const pot of pots) {
    const last = out.at(-1);
    if (last === undefined || winnerSeats(last) !== winnerSeats(pot)) {
      out.push(pot);
      continue;
    }
    out[out.length - 1] = {
      amount: (BigInt(last.amount) + BigInt(pot.amount)).toString(),
      winners: last.winners.map((w) => ({ seat: w.seat, amount: pot.winners.reduce((sum, x) => (x.seat === w.seat ? sum + BigInt(x.amount) : sum), BigInt(w.amount)).toString() })),
    };
  }
  return out;
}

/** The pots as shown, in award order, or null when the result does not carry them. */
export function readPots(result: HandResultView): ServerPot[] | null {
  const raw = (result as unknown as { pots?: unknown }).pots;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const ok = raw.every(
    (p) => typeof p === "object" && p !== null && wei((p as ServerPot).amount) && Array.isArray((p as ServerPot).winners) && (p as ServerPot).winners.every((w) => int(w.seat) && wei(w.amount)),
  );
  return ok ? mergePots(raw as ServerPot[]) : null;
}
