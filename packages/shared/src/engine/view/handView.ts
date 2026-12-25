// Pure builders from engine state to the wire views. Wei become decimal strings here.
import type { HandActionKind, HandActionView, HandStage, LegalView, PotView, PublicHandView, TurnView } from "../../api/table.js";
import type { HandState, LegalActions } from "../types.js";

export interface ActiveTurn {
  seat: number;
  seq: number;
  legal: LegalActions;
  /** Unix seconds: the hand's last progress plus the contract's act timeout. */
  deadlineAt: number;
  /** The same moment on the server's clock, in milliseconds: the one to show. */
  deadlineMs: number;
  /** The seat's action was accepted and is on its way to the chain. */
  received?: true;
}

export function legalView(legal: LegalActions): LegalView {
  return {
    fold: legal.fold,
    check: legal.check,
    call: legal.call === null ? null : legal.call.toString(),
    raiseMin: legal.raiseTo === null ? null : legal.raiseTo.min.toString(),
    raiseMax: legal.raiseTo === null ? null : legal.raiseTo.max.toString(),
  };
}

/** Without `deadlineAt`: it is chain time, and pages that get it count down to it on the wall clock instead of `deadlineMs`. */
export function turnView(turn: ActiveTurn): TurnView {
  return { seat: turn.seat, seq: turn.seq, legal: legalView(turn.legal), deadlineMs: turn.deadlineMs, ...(turn.received ? { received: turn.received } : {}) };
}

export interface HandViewInput {
  handId: bigint;
  stage: HandStage;
  buttonSeat: number | null;
  engine: HandState | null;
  board: readonly number[];
  turn: ActiveTurn | null;
  actions: readonly HandActionView[];
  /** Unix seconds of the hand's last progress on the chain, once known. */
  lastProgress: number | null;
}

export function publicHand(input: HandViewInput): PublicHandView {
  const { engine } = input;
  const pot = engine === null ? 0n : engine.committed.reduce((sum, c) => sum + c, 0n);
  return {
    handId: input.handId.toString(),
    stage: input.stage,
    buttonSeat: input.buttonSeat,
    street: engine === null ? 0 : engine.street,
    board: [...input.board],
    pot: pot.toString(),
    betToMatch: (engine?.betToMatch ?? 0n).toString(),
    turn: input.turn === null ? null : turnView(input.turn),
    actions: [...input.actions],
    ...(input.lastProgress === null ? {} : { lastProgress: input.lastProgress }),
  };
}

export interface SeatOverlay {
  stack: bigint;
  folded: boolean;
  allIn: boolean;
  streetBet: bigint;
  committed: bigint;
}

/** Per table seat number: the in-hand figures of every snapshot seat. */
export function seatOverlays(engine: HandState): Map<number, SeatOverlay> {
  const out = new Map<number, SeatOverlay>();
  engine.seatNumbers.forEach((seat, pos) => {
    const stack = engine.stacks[pos] as bigint;
    const folded = engine.folded[pos] as boolean;
    out.set(seat, {
      stack,
      folded,
      allIn: !folded && stack === 0n,
      streetBet: engine.streetCommitted[pos] as bigint,
      committed: engine.committed[pos] as bigint,
    });
  });
  return out;
}

export const SMALL_BLIND_SEQ = -2;
export const BIG_BLIND_SEQ = -1;

/** Engine pots to the wire shape, positions to seat numbers. A pot that rake emptied is left out: there is nothing to award. */
export function potViews(
  pots: readonly { readonly amount: bigint; readonly winners: readonly { readonly pos: number; readonly amount: bigint }[] }[],
  seats: readonly number[],
): PotView[] {
  return pots
    .filter((pot) => pot.amount > 0n)
    .map((pot) => ({
      amount: pot.amount.toString(),
      winners: pot.winners
        .filter((w) => w.amount > 0n)
        .map((w) => ({ seat: seats[w.pos] as number, amount: w.amount.toString() })),
    }));
}

export function blindAction(seat: number, kind: "small" | "big", amount: bigint): HandActionView {
  return {
    seq: kind === "small" ? SMALL_BLIND_SEQ : BIG_BLIND_SEQ,
    seat,
    street: 0,
    kind: kind === "small" ? "smallBlind" : "bigBlind",
    amount: amount.toString(),
    to: amount.toString(),
  };
}

/** The confirmed step that took `before` to `after` (the engine's own transition), for the public list. */
export function describeAction(before: HandState, after: HandState, action: number, timedOut: boolean): HandActionView {
  const pos = before.toAct as number;
  const amount = (before.stacks[pos] as bigint) - (after.stacks[pos] as bigint);
  const emptied = (after.stacks[pos] as bigint) === 0n && amount > 0n;
  let kind: HandActionKind;
  if (action === 0) kind = timedOut ? "timeoutFold" : "fold";
  else if (action === 1) kind = "check";
  else if (emptied) kind = "allIn";
  else if (action === 2) kind = "call";
  else kind = before.betToMatch === 0n ? "bet" : "raise";
  return {
    seq: before.nextSeq,
    seat: before.seatNumbers[pos] as number,
    street: before.street,
    kind,
    amount: amount.toString(),
    to: ((before.streetCommitted[pos] as bigint) + amount).toString(),
  };
}
