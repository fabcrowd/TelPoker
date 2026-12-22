import {
  ActionKind,
  applyAction,
  applyDeal,
  legalActions,
  openHand,
  postBlind,
  type ActionValue,
  type HandConfig,
  type HandState,
} from "../../src/index.js";

export const CONFIG: HandConfig = { smallBlind: 5n, bigBlind: 10n, rakeBps: 500, rakeCap: 100n };

export function seatsOf(stacks: readonly bigint[], seatNumbers?: readonly number[]): { seat: number; stack: bigint }[] {
  return stacks.map((stack, i) => ({ seat: seatNumbers?.[i] ?? i, stack }));
}

/** Opens a hand and posts both blinds; the state awaits the street 0 deal. */
export function blinds(
  stacks: readonly bigint[],
  config: HandConfig = CONFIG,
  seatNumbers?: readonly number[],
  prevButtonSeat: number | null = null,
): HandState {
  let s = openHand(config, seatsOf(stacks, seatNumbers), prevButtonSeat);
  s = postBlind(s).state;
  return postBlind(s).state;
}

/** Blinds posted and the hole commitments dealt. */
export function preflop(stacks: readonly bigint[], config: HandConfig = CONFIG): HandState {
  return applyDeal(blinds(stacks, config), 0);
}

export function act(s: HandState, pos: number, action: ActionValue, amount = 0n): HandState {
  return applyAction(s, { pos, action, amount });
}

export const fold = (s: HandState, pos: number): HandState => act(s, pos, ActionKind.Fold);
export const check = (s: HandState, pos: number): HandState => act(s, pos, ActionKind.Check);
export const call = (s: HandState, pos: number): HandState => act(s, pos, ActionKind.Call);
export const raise = (s: HandState, pos: number, to: bigint): HandState => act(s, pos, ActionKind.RaiseTo, to);

export function legal(s: HandState): NonNullable<ReturnType<typeof legalActions>> {
  const l = legalActions(s);
  if (l === null) throw new Error("no actor");
  return l;
}

export function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
