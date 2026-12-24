// Betting rules of PLAN 3.12: who may act, what is legal, how a street ends.
import {
  ActionKind,
  IllegalActionError,
  LAST_STREET,
  Phase,
  type ActionInput,
  type HandState,
  type LegalActions,
} from "./types.js";

export function setAt<T>(items: readonly T[], index: number, value: T): T[] {
  const copy = items.slice();
  copy[index] = value;
  return copy;
}

export function canBet(state: HandState, pos: number): boolean {
  return !state.folded[pos] && (state.stacks[pos] as bigint) > 0n;
}

export function unfoldedCount(state: HandState): number {
  return state.folded.filter((f) => !f).length;
}

/** First seat that can bet, walking from the seat after `startAfter` and wrapping. */
function nextBettor(state: HandState, startAfter: number): number | null {
  const n = state.seatNumbers.length;
  for (let k = 1; k <= n; k++) {
    const pos = (startAfter + k) % n;
    if (canBet(state, pos)) return pos;
  }
  return null;
}

function matched(state: HandState, pos: number): boolean {
  return (state.streetCommitted[pos] as bigint) >= state.betToMatch;
}

/** No other unfolded seat has put more in on this street: a short big blind leaves the bet to match above them all. */
function coversOpponents(state: HandState, pos: number): boolean {
  const own = state.streetCommitted[pos] as bigint;
  return state.streetCommitted.every((c, i) => i === pos || state.folded[i] || c <= own);
}

function streetIsOver(state: HandState): boolean {
  const bettors = state.stacks.map((_, i) => i).filter((i) => canBet(state, i));
  if (bettors.length === 0) return true;
  if (bettors.length === 1) return coversOpponents(state, bettors[0] as number);
  return bettors.every((i) => state.acted[i] && matched(state, i));
}

/** Closes the street: the next street awaits its deal, or the hand awaits settle after the river. */
function endStreet(state: HandState): HandState {
  if (state.street >= LAST_STREET) return { ...state, phase: Phase.AwaitSettle, toAct: null };
  const n = state.seatNumbers.length;
  return {
    ...state,
    phase: Phase.AwaitDeal,
    street: state.street + 1,
    toAct: null,
    betToMatch: 0n,
    lastFullRaise: state.config.bigBlind,
    streetCommitted: new Array<bigint>(n).fill(0n),
    acted: new Array<boolean>(n).fill(false),
  };
}

/** The order of checks after the blinds, a deal and every action (PLAN 3.12). */
export function resolve(state: HandState, startAfter: number): HandState {
  if (unfoldedCount(state) === 1) return { ...state, phase: Phase.AwaitSettle, toAct: null };
  if (streetIsOver(state)) return endStreet(state);
  return { ...state, phase: Phase.Betting, toAct: nextBettor(state, startAfter) };
}

export function legalActions(state: HandState): LegalActions | null {
  const pos = state.toAct;
  if (state.phase !== Phase.Betting || pos === null) return null;
  const stack = state.stacks[pos] as bigint;
  const street = state.streetCommitted[pos] as bigint;
  const owed = state.betToMatch - street;
  const max = street + stack;
  let raiseTo: LegalActions["raiseTo"] = null;
  if (max > state.betToMatch && !state.acted[pos]) {
    const min = state.betToMatch + state.lastFullRaise;
    raiseTo = max < min ? { min: max, max } : { min, max };
  }
  return {
    fold: true,
    check: owed === 0n,
    call: owed > 0n ? (owed < stack ? owed : stack) : null,
    raiseTo,
  };
}

function reject(code: "wrong-phase" | "wrong-position" | "bad-action" | "bad-amount", why: string): never {
  throw new IllegalActionError(code, why);
}

function validate(state: HandState, input: ActionInput, legal: LegalActions | null): LegalActions {
  if (state.phase !== Phase.Betting || legal === null) reject("wrong-phase", `phase ${state.phase}`);
  if (input.pos !== state.toAct) reject("wrong-position", `position ${input.pos}, actor ${state.toAct}`);
  if (input.action !== ActionKind.RaiseTo && input.amount !== 0n) reject("bad-amount", "amount must be 0");
  switch (input.action) {
    case ActionKind.Fold:
      break;
    case ActionKind.Check:
      if (!legal.check) reject("bad-action", "a call is owed");
      break;
    case ActionKind.Call:
      if (legal.call === null) reject("bad-action", "nothing is owed");
      break;
    case ActionKind.RaiseTo:
      if (legal.raiseTo === null) reject("bad-action", "raising is not allowed");
      if (input.amount < legal.raiseTo.min || input.amount > legal.raiseTo.max) {
        reject("bad-amount", `raise-to ${input.amount} outside ${legal.raiseTo.min}..${legal.raiseTo.max}`);
      }
      break;
    default:
      reject("bad-action", `unknown action ${String(input.action)}`);
  }
  return legal;
}

export function applyAction(state: HandState, input: ActionInput): HandState {
  const legal = validate(state, input, legalActions(state));
  const pos = input.pos;
  const stack = state.stacks[pos] as bigint;
  const street = state.streetCommitted[pos] as bigint;

  let pay = 0n;
  let betToMatch = state.betToMatch;
  let lastFullRaise = state.lastFullRaise;
  let acted = setAt(state.acted, pos, true);
  let folded = state.folded;

  if (input.action === ActionKind.Fold) {
    folded = setAt(state.folded, pos, true);
  } else if (input.action === ActionKind.Call) {
    pay = legal.call as bigint;
  } else if (input.action === ActionKind.RaiseTo) {
    pay = input.amount - street;
    if (input.amount - state.betToMatch >= state.lastFullRaise) {
      lastFullRaise = input.amount - state.betToMatch;
      acted = acted.map((_, i) => i === pos);
    }
    betToMatch = input.amount;
  }

  const next: HandState = {
    ...state,
    stacks: setAt(state.stacks, pos, stack - pay),
    committed: setAt(state.committed, pos, (state.committed[pos] as bigint) + pay),
    streetCommitted: setAt(state.streetCommitted, pos, street + pay),
    folded,
    acted,
    betToMatch,
    lastFullRaise,
    nextSeq: state.nextSeq + 1,
  };
  return resolve(next, pos);
}

/** Check when a check is legal, fold otherwise; uses a seq like any action. */
export function applyTimeout(state: HandState): HandState {
  const legal = legalActions(state);
  if (legal === null || state.toAct === null) reject("wrong-phase", `phase ${state.phase}`);
  const action = legal.check ? ActionKind.Check : ActionKind.Fold;
  return applyAction(state, { pos: state.toAct, action, amount: 0n });
}
