// Hand lifecycle: open, blinds, deals, settle.
import { resolve, setAt } from "./betting.js";
import { computePayouts, type PotAward } from "./payouts.js";
import {
  IllegalActionError,
  MAX_SEATS,
  MIN_SEATS,
  Phase,
  type BlindPosted,
  type HandConfig,
  type HandState,
  type SeatSnapshot,
} from "./types.js";

const BOARD_AFTER_STREET = [0, 3, 4, 5] as const;

function badConfig(message: string): IllegalActionError {
  return new IllegalActionError("bad-config", message);
}

/** Lowest snapshot seat number above the previous button seat, else the lowest in the snapshot. */
export function pickButtonPos(seatNumbers: readonly number[], prevButtonSeat: number | null): number {
  if (prevButtonSeat === null) return 0;
  const above = seatNumbers.findIndex((seat) => seat > prevButtonSeat);
  return above === -1 ? 0 : above;
}

/** The hand fee per dealt-in seat; 0n when the config has none. */
export function handFeeOf(config: HandConfig): bigint {
  return config.handFee ?? 0n;
}

/**
 * `snapshot` carries stacks before the hand fee. With a fee, a seat whose stack is at or below it is not dealt in,
 * and every other seat pays it here, before the blinds (the contract takes it at startHand).
 */
export function openHand(
  config: HandConfig,
  snapshot: readonly SeatSnapshot[],
  prevButtonSeat: number | null,
): HandState {
  const fee = handFeeOf(config);
  if (fee < 0n) throw badConfig("negative hand fee");
  const seats = fee > 0n ? snapshot.filter((s) => s.stack > fee) : snapshot;
  const n = seats.length;
  if (n < MIN_SEATS || n > MAX_SEATS) throw badConfig(`${n} seats`);
  if (config.smallBlind <= 0n || config.bigBlind <= 0n) throw badConfig("blinds must be positive");
  seats.forEach((s, i) => {
    if (!Number.isInteger(s.seat) || s.seat < 0 || s.seat > 254) throw badConfig(`seat number ${s.seat}`);
    if (i > 0 && s.seat <= (seats[i - 1] as SeatSnapshot).seat) throw badConfig("seats must ascend");
    if (s.stack <= 0n) throw badConfig("every snapshot seat needs chips");
  });
  const buttonPos = pickButtonPos(
    seats.map((s) => s.seat),
    prevButtonSeat,
  );
  const smallBlindPos = n === 2 ? buttonPos : (buttonPos + 1) % n;
  const bigBlindPos = (smallBlindPos + 1) % n;
  const zeros = new Array<bigint>(n).fill(0n);
  const stacks = seats.map((s) => s.stack - fee);
  return {
    config,
    seatNumbers: seats.map((s) => s.seat),
    startStacks: seats.map((s) => s.stack),
    phase: Phase.Blinds,
    street: 0,
    buttonPos,
    smallBlindPos,
    bigBlindPos,
    blindsPosted: 0,
    toAct: null,
    betToMatch: 0n,
    lastFullRaise: config.bigBlind,
    nextSeq: 0,
    stacks,
    committed: zeros,
    streetCommitted: zeros,
    folded: new Array<boolean>(n).fill(false),
    acted: new Array<boolean>(n).fill(false),
    boardCount: 0,
    flopDealt: false,
  };
}

export function postBlind(state: HandState): { state: HandState; posted: BlindPosted } {
  if (state.phase !== Phase.Blinds) {
    throw new IllegalActionError("wrong-phase", `phase ${state.phase}`);
  }
  const small = state.blindsPosted === 0;
  const pos = small ? state.smallBlindPos : state.bigBlindPos;
  const blind = small ? state.config.smallBlind : state.config.bigBlind;
  const stack = state.stacks[pos] as bigint;
  const amount = blind < stack ? blind : stack;
  const posted = {
    ...state,
    stacks: setAt(state.stacks, pos, stack - amount),
    committed: setAt(state.committed, pos, (state.committed[pos] as bigint) + amount),
    streetCommitted: setAt(state.streetCommitted, pos, (state.streetCommitted[pos] as bigint) + amount),
    blindsPosted: state.blindsPosted + 1,
  };
  const next: HandState = small
    ? posted
    : { ...posted, phase: Phase.AwaitDeal, betToMatch: state.config.bigBlind };
  return { state: next, posted: { pos, amount, kind: small ? "small" : "big" } };
}

/** Street 0 posts the hole commitments, 1 the flop, 2 the turn, 3 the river. */
export function applyDeal(state: HandState, street: number): HandState {
  if (state.phase !== Phase.AwaitDeal) throw new IllegalActionError("wrong-phase", `phase ${state.phase}`);
  if (street !== state.street) throw new IllegalActionError("wrong-street", `deal ${street}, expected ${state.street}`);
  const dealt: HandState = {
    ...state,
    boardCount: BOARD_AFTER_STREET[street] as number,
    flopDealt: state.flopDealt || street >= 1,
  };
  return resolve(dealt, street === 0 ? state.bigBlindPos : state.buttonPos);
}

export interface SettleResult {
  readonly state: HandState;
  readonly payouts: readonly bigint[];
  readonly rake: bigint;
  readonly uncalled: bigint;
  readonly pots: readonly PotAward[];
  /** The hand fee each dealt-in seat paid (0n without a fee), and the sum the table keeps. */
  readonly handFee: bigint;
  readonly handFeeTotal: bigint;
}

/** A void returns every committed chip and the hand fee: each seat is back at its stack from before the hand. */
export function voidHand(state: HandState): HandState {
  return { ...state, phase: Phase.Voided, toAct: null, stacks: [...state.startStacks] };
}

export function settle(state: HandState, scores: readonly number[]): SettleResult {
  if (state.phase !== Phase.AwaitSettle) {
    throw new IllegalActionError("wrong-phase", `phase ${state.phase}`);
  }
  const { payouts, rake, uncalled, pots } = computePayouts({
    committed: state.committed,
    folded: state.folded,
    scores,
    rakeBps: state.config.rakeBps,
    rakeCap: state.config.rakeCap,
    flopDealt: state.flopDealt,
  });
  const stacks = state.stacks.map((s, i) => s + (payouts[i] as bigint));
  const handFee = handFeeOf(state.config);
  const handFeeTotal = handFee * BigInt(state.seatNumbers.length);
  return { state: { ...state, phase: Phase.Settled, toAct: null, stacks }, payouts, rake, uncalled, pots, handFee, handFeeTotal };
}

