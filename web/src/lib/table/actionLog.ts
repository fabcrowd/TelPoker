import { parseWeiString, type PublicSeatView, type PublicTableState } from "@telcoinpoker/shared";
import { unitText } from "./amounts";
import { readActions, type ServerAction } from "./serverFields";

/**
 * The table state carries no action history, so the page derives it by comparing each state with the one before:
 * a seat that folded, a seat whose committed chips grew, and the seat whose turn passed without chips (a check).
 * Two actions between two state messages cannot always be told apart: a check by a seat that did not hold the turn
 * in the earlier state is missed. A server field `lastAction {seat, kind, amount}` on the hand view would make it exact.
 */
export type ActionKind = "fold" | "check" | "call" | "bet" | "raise" | "allin" | "sb" | "bb";

export interface ActionTag {
  kind: ActionKind;
  text: string;
  /** Chips this action added, and the seat's street total after it (wei). Absent for a fold and a check. */
  added?: bigint;
  to?: bigint;
}

export type LogEntry =
  | { type: "street"; street: number; board: number[] }
  | { type: "action"; seat: number; username: string; bot?: true; tag: ActionTag };

export interface ActionTracker {
  handId: string | null;
  street: number;
  entries: LogEntry[];
  /** The last action of each seat on the current street; cleared when the next street starts. */
  tags: Record<number, ActionTag>;
  /** The finished hand's log, kept next to its receipt. */
  previous: { handId: string; entries: LogEntry[] } | null;
  last: PublicTableState | null;
  /** What the last state added to `entries`, and the street bets standing before it: what the motion layer plays. */
  fresh: LogEntry[];
  prevBets: Array<{ seat: number; amount: bigint }>;
  /** Counts states folded in, so a consumer plays each batch once. */
  batch: number;
  /** The highest server action seq folded in (NO_SEQ before any; blinds use -2 and -1); used only when the server sends `hand.actions`. */
  lastSeq: number;
}

export const STREET_NAMES = ["Pre-flop", "Flop", "Turn", "River"] as const;

/** Below every real seq: the blinds carry -2 and -1, player actions 0 and up. */
export const NO_SEQ = -Infinity;

export const emptyTracker = (): ActionTracker => ({ handId: null, street: 0, entries: [], tags: {}, previous: null, last: null, fresh: [], prevBets: [], batch: 0, lastSeq: NO_SEQ });

/** A tag's words with its amount written by `format`: a bet, a raise and an all-in name the street total, a call and a blind what was added. */
export function tagLabel(t: ActionTag, format: (wei: bigint) => string): string {
  const amount = t.kind === "bet" || t.kind === "raise" || t.kind === "allin" ? t.to : t.added;
  return amount === undefined ? t.text : t.text.replace(unitText(amount), format(amount));
}

const tag = (kind: ActionKind, text: string, added?: bigint, to?: bigint): ActionTag => ({ kind, text, ...(added !== undefined ? { added } : {}), ...(to !== undefined ? { to } : {}) });
const wei = (s: string): bigint => parseWeiString(s);

function describe(before: PublicSeatView, after: PublicSeatView, prev: PublicTableState, next: PublicTableState): ActionTag | null {
  if (!before.folded && after.folded) return tag("fold", "Fold");
  const added = wei(after.committed) - wei(before.committed);
  if (added <= 0n) return null;
  const sameStreet = (next.hand?.street ?? 0) === (prev.hand?.street ?? 0);
  const streetTotal = (sameStreet ? wei(after.streetBet) : wei(before.streetBet) + added);
  if (after.allIn && !before.allIn) return tag("allin", `All in ${unitText(streetTotal)}`, added, streetTotal);
  const toMatch = wei(prev.hand?.betToMatch ?? "0");
  if (toMatch === 0n) return tag("bet", `Bet ${unitText(streetTotal)}`, added, streetTotal);
  if (streetTotal > toMatch) return tag("raise", `Raise to ${unitText(streetTotal)}`, added, streetTotal);
  return tag("call", `Call ${unitText(added)}`, added, streetTotal);
}

/** The blinds are already posted when a hand first appears: name them by the table's blind amounts. */
function blindTags(next: PublicTableState): Array<[PublicSeatView, ActionTag]> {
  const out: Array<[PublicSeatView, ActionTag]> = [];
  for (const seat of next.seats) {
    const bet = wei(seat.streetBet);
    if (!seat.inHand || bet === 0n) continue;
    if (bet === wei(next.rules.bigBlind)) out.push([seat, tag("bb", `Big blind ${unitText(bet)}`, bet, bet)]);
    else if (bet === wei(next.rules.smallBlind)) out.push([seat, tag("sb", `Small blind ${unitText(bet)}`, bet, bet)]);
    else if (seat.allIn) out.push([seat, tag("allin", `All in ${unitText(bet)}`, bet, bet)]);
  }
  return out;
}


export const SERVER_TAGS: Record<ServerAction["kind"], (a: bigint, to: bigint) => [ActionKind, string]> = {
  smallBlind: (a) => ["sb", `Small blind ${unitText(a)}`],
  bigBlind: (a) => ["bb", `Big blind ${unitText(a)}`],
  fold: () => ["fold", "Fold"],
  timeoutFold: () => ["fold", "Fold (timed out)"],
  check: () => ["check", "Check"],
  call: (a) => ["call", `Call ${unitText(a)}`],
  bet: (_a, to) => ["bet", `Bet ${unitText(to)}`],
  raise: (_a, to) => ["raise", `Raise to ${unitText(to)}`],
  allIn: (_a, to) => ["allin", `All in ${unitText(to)}`],
};

/** The exact path: the server named every confirmed action, so nothing is guessed. */
function exactTag(a: ServerAction): ActionTag {
  const added = wei(a.amount);
  const to = wei(a.to);
  const [kind, text] = SERVER_TAGS[a.kind](added, to);
  return kind === "fold" || kind === "check" ? { kind, text } : { kind, text, added, to };
}

type Seat = PublicTableState["seats"][number];
const who = (seat: Seat): { username: string; bot?: true } => ({ username: seat.username, ...(seat.bot ? { bot: true as const } : {}) });

/** A street's full board, or none of it: the server names a new street before its cards are dealt. */
const streetBoard = (street: number, board: readonly number[]): number[] => (board.length >= street + 2 ? board.slice(0, street + 2) : []);

/** One entry for every street after `from`: an all-in run-out brings several at once. */
function streetEntries(from: number, to: number, board: readonly number[]): LogEntry[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, k) => ({ type: "street", street: from + k + 1, board: streetBoard(from + k + 1, board) }));
}

/** Gives the headings still without cards their board once the state has it. A filled heading is a new entry, so it counts as fresh. */
function fillStreets(entries: readonly LogEntry[], board: readonly number[]): LogEntry[] {
  return entries.map((e) => {
    if (e.type !== "street" || e.street === 0 || e.board.length > 0) return e;
    const cards = streetBoard(e.street, board);
    return cards.length > 0 ? { ...e, board: cards } : e;
  });
}

/** The entries of `after` that `before` did not hold. */
function added(before: readonly LogEntry[], after: readonly LogEntry[]): LogEntry[] {
  const known = new Set(before);
  return after.filter((e) => !known.has(e));
}

/** The tracker without the streets its last state brought: while run-out cards still lie face down, no text may name them. */
export function withoutFreshStreets(tracker: ActionTracker): ActionTracker {
  const hidden = new Set<LogEntry>(tracker.fresh.filter((e) => e.type === "street"));
  return hidden.size === 0 ? tracker : { ...tracker, entries: tracker.entries.filter((e) => !hidden.has(e)), fresh: tracker.fresh.filter((e) => !hidden.has(e)) };
}

function trackActions(tracker: ActionTracker, next: PublicTableState, acts: ServerAction[], base: ActionTracker): ActionTracker {
  const names = new Map(next.seats.map((x) => [x.seat, who(x)]));
  const hand = next.hand!;
  const entries = [...base.entries];
  let tags = { ...base.tags };
  let street = base.street;
  const fresh = acts.filter((a) => a.seq > base.lastSeq);
  for (const a of fresh) {
    if (a.street > street) {
      tags = Object.fromEntries(Object.entries(tags).filter(([, t]) => t.kind === "fold" || t.kind === "allin"));
      entries.push(...streetEntries(street, a.street, hand.board));
      street = a.street;
    }
    const found = exactTag(a);
    tags[a.seat] = found;
    entries.push({ type: "action", seat: a.seat, ...(names.get(a.seat) ?? { username: `Seat ${a.seat + 1}` }), tag: found });
  }
  if (hand.street > street) {
    tags = Object.fromEntries(Object.entries(tags).filter(([, t]) => t.kind === "fold" || t.kind === "allin"));
    entries.push(...streetEntries(street, hand.street, hand.board));
  }
  const prevBets = tracker.last ? tracker.last.seats.map((x) => ({ seat: x.seat, amount: wei(x.streetBet) })).filter((b) => b.amount > 0n) : [];
  const lastSeq = fresh.length > 0 ? Math.max(...fresh.map((a) => a.seq)) : base.lastSeq;
  const filled = fillStreets(entries, hand.board);
  return { ...base, street: hand.street, entries: filled, tags, last: next, fresh: added(base.entries, filled), prevBets, batch: tracker.batch + 1, lastSeq };
}

/** Folds the next table state into the tracker. Pure: returns a new tracker. */
export function trackState(tracker: ActionTracker, next: PublicTableState): ActionTracker {
  const hand = next.hand;
  const prev = tracker.last;
  if (!hand) {
    const done = tracker.handId !== null && tracker.entries.length > 0 ? { handId: tracker.handId, entries: tracker.entries } : tracker.previous;
    return { handId: null, street: 0, entries: [], tags: {}, previous: done, last: next, fresh: [], prevBets: [], batch: tracker.batch + 1, lastSeq: NO_SEQ };
  }
  if (tracker.handId !== hand.handId || prev === null || prev.hand === null) {
    const previous = tracker.handId !== null && tracker.entries.length > 0 ? { handId: tracker.handId, entries: tracker.entries } : tracker.previous;
    const acts = readActions(hand);
    if (acts !== null) {
      const base: ActionTracker = { handId: hand.handId, street: 0, entries: [{ type: "street", street: 0, board: [] }], tags: {}, previous, last: null, fresh: [], prevBets: [], batch: tracker.batch, lastSeq: NO_SEQ };
      return trackActions(tracker, next, acts, base);
    }
    const tags: Record<number, ActionTag> = {};
    const entries: LogEntry[] = [{ type: "street", street: hand.street, board: streetBoard(hand.street, hand.board) }];
    for (const [seat, t] of blindTags(next)) {
      tags[seat.seat] = t;
      entries.push({ type: "action", seat: seat.seat, ...who(seat), tag: t });
    }
    return { handId: hand.handId, street: hand.street, entries, tags, previous, last: next, fresh: entries, prevBets: [], batch: tracker.batch + 1, lastSeq: NO_SEQ };
  }

  const acts = readActions(hand);
  if (acts !== null) return trackActions(tracker, next, acts, tracker);
  const entries = [...tracker.entries];
  const prevBets = prev.seats.map((x) => ({ seat: x.seat, amount: wei(x.streetBet) })).filter((b) => b.amount > 0n);
  let tags = { ...tracker.tags };
  const prevTurn = prev.hand.turn;
  const turnMoved = prevTurn !== null && (hand.turn === null || hand.turn.seq !== prevTurn.seq);
  for (const after of next.seats) {
    const before = prev.seats.find((s) => s.seat === after.seat);
    if (!before) continue;
    let found = describe(before, after, prev, next);
    if (found === null && turnMoved && prevTurn.seat === after.seat && !after.folded) found = tag("check", "Check");
    if (found === null) continue;
    tags[after.seat] = found;
    entries.push({ type: "action", seat: after.seat, ...who(after), tag: found });
  }
  if (hand.street !== tracker.street) {
    // A new street starts: the tags of the street before it are cleared, except that a fold stays on the seat.
    tags = Object.fromEntries(Object.entries(tags).filter(([, t]) => t.kind === "fold" || t.kind === "allin").map(([k, t]) => [k, t]));
    entries.push(...streetEntries(tracker.street, hand.street, hand.board));
  }
  const filled = fillStreets(entries, hand.board);
  return { ...tracker, street: hand.street, entries: filled, tags, last: next, fresh: added(tracker.entries, filled), prevBets, batch: tracker.batch + 1 };
}
