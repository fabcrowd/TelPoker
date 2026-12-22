import {
  ActionKind,
  Phase,
  applyAction,
  applyDeal,
  applyTimeout,
  deal,
  deriveDeck,
  holeCommitment,
  legalActions,
  openHand,
  postBlind,
  rank7,
  settle,
  type ActionValue,
  type HandConfig,
  type HandState,
  type LegalActions,
  type SeatSnapshot,
} from "@telcoinpoker/shared";
import type { Hex } from "viem";
import { describePots, type PotInfo } from "./potInfo.js";

export type StrategyName = "sidepot" | "foldPreflop" | "showdown" | "timeoutFold" | "leave" | "random";

export type Step =
  | { t: "start" }
  | { t: "blind"; seat: number; kind: "small" | "big"; amount: bigint }
  | { t: "commit"; commitments: Hex[] }
  | { t: "leave"; seat: number }
  | { t: "act"; pos: number; seat: number; seq: number; action: ActionValue; amount: bigint; moved: bigint }
  /** `wait: "actTimeout"` waits out the act timeout (seconds of chain time); `"now"` is a seat that asked to leave (the contract allows it at once). */
  | { t: "timeout"; pos: number; seat: number; seq: number; wait: "actTimeout" | "now"; folds: boolean; moved: bigint }
  | { t: "deal"; street: number; cards: number[] }
  | { t: "settle"; payouts: bigint[]; rake: bigint; uncalled: bigint };

export interface HandScript {
  steps: Step[];
  deck: number[];
  pots: PotInfo;
  rake: bigint;
  payouts: bigint[];
  boardCount: number;
  timeoutFolded: boolean;
  leaverSeat: number | null;
}

export interface HandPlanInput {
  config: HandConfig;
  handId: bigint;
  seats: readonly SeatSnapshot[];
  prevButtonSeat: number | null;
  serverSeed: Hex;
  playerSeeds: readonly Hex[];
  strategy: StrategyName;
  /** Uniform in [0, 1). Only the random strategy and its raise sizes use it. */
  rng: () => number;
}

type Choice = { kind: "action"; action: ActionValue; amount: bigint } | { kind: "timeout" };

const RANDOM_FOLD = 0.12;
const RANDOM_RAISE = 0.22;
const RANDOM_ALL_IN = 0.2;
const RANDOM_RAISE_SPAN_BIG_BLINDS = 4n;

function callOrCheck(legal: LegalActions): Choice {
  return legal.call !== null ? { kind: "action", action: ActionKind.Call, amount: 0n } : { kind: "action", action: ActionKind.Check, amount: 0n };
}

function foldOrCheck(legal: LegalActions): Choice {
  return legal.check ? { kind: "action", action: ActionKind.Check, amount: 0n } : { kind: "action", action: ActionKind.Fold, amount: 0n };
}

function randomChoice(state: HandState, legal: LegalActions, rng: () => number): Choice {
  const roll = rng();
  if (roll < RANDOM_FOLD && !legal.check) return { kind: "action", action: ActionKind.Fold, amount: 0n };
  if (legal.raiseTo !== null && roll > 1 - RANDOM_RAISE) {
    const { min, max } = legal.raiseTo;
    if (rng() < RANDOM_ALL_IN) return { kind: "action", action: ActionKind.RaiseTo, amount: max };
    const span = RANDOM_RAISE_SPAN_BIG_BLINDS * state.config.bigBlind;
    const cap = min + span < max ? min + span : max;
    const offset = BigInt(Math.floor(rng() * Number(cap - min + 1n)));
    return { kind: "action", action: ActionKind.RaiseTo, amount: min + offset };
  }
  return callOrCheck(legal);
}

function decide(input: HandPlanInput, state: HandState, legal: LegalActions, decisions: number): Choice {
  switch (input.strategy) {
    case "sidepot":
      return legal.raiseTo !== null ? { kind: "action", action: ActionKind.RaiseTo, amount: legal.raiseTo.max } : callOrCheck(legal);
    case "foldPreflop":
      return state.street === 0 ? foldOrCheck(legal) : callOrCheck(legal);
    case "timeoutFold":
      return decisions === 0 ? { kind: "timeout" } : callOrCheck(legal);
    case "random":
      return randomChoice(state, legal, input.rng);
    default:
      return callOrCheck(legal);
  }
}

function dealPending(state: HandState, board: readonly number[], steps: Step[]): HandState {
  let current = state;
  while (current.phase === Phase.AwaitDeal) {
    const street = current.street;
    const cards = street === 1 ? board.slice(0, 3) : street === 2 ? [board[3] as number] : [board[4] as number];
    steps.push({ t: "deal", street, cards });
    current = applyDeal(current, street);
  }
  return current;
}

/**
 * Pure: plays one whole hand through the shared engine and lists, in order, the transactions the driver must send.
 * The caller chooses the seeds; the engine only decides what is legal.
 */
export function scriptHand(input: HandPlanInput): HandScript {
  const { config, seats, serverSeed, playerSeeds } = input;
  const n = seats.length;
  const deck = deriveDeck(serverSeed, playerSeeds);
  const { holes, board } = deal(deck, n);
  const steps: Step[] = [{ t: "start" }];

  let state = openHand(config, seats, input.prevButtonSeat);
  const small = postBlind(state);
  steps.push({ t: "blind", seat: state.seatNumbers[small.posted.pos] as number, kind: "small", amount: small.posted.amount });
  const big = postBlind(small.state);
  steps.push({ t: "blind", seat: state.seatNumbers[big.posted.pos] as number, kind: "big", amount: big.posted.amount });
  state = applyDeal(big.state, 0);
  steps.push({
    t: "commit",
    commitments: holes.map((h, i) => holeCommitment(serverSeed, input.handId, state.seatNumbers[i] as number, h[0], h[1])),
  });

  const leaverPos = input.strategy === "leave" ? state.smallBlindPos : null;
  if (leaverPos !== null) steps.push({ t: "leave", seat: state.seatNumbers[leaverPos] as number });
  state = dealPending(state, board, steps);

  let decisions = 0;
  let timeoutFolded = false;
  while (state.phase === Phase.Betting) {
    const pos = state.toAct as number;
    const seat = state.seatNumbers[pos] as number;
    const legal = legalActions(state) as LegalActions;
    const choice: Choice = pos === leaverPos ? { kind: "timeout" } : decide(input, state, legal, decisions);
    decisions += 1;
    const stackBefore = state.stacks[pos] as bigint;
    if (choice.kind === "timeout") {
      const folds = !legal.check;
      const seq = state.nextSeq;
      state = applyTimeout(state);
      steps.push({ t: "timeout", pos, seat, seq, wait: pos === leaverPos ? "now" : "actTimeout", folds, moved: stackBefore - (state.stacks[pos] as bigint) });
      timeoutFolded ||= folds;
    } else {
      const seq = state.nextSeq;
      state = applyAction(state, { pos, action: choice.action, amount: choice.amount });
      steps.push({ t: "act", pos, seat, seq, action: choice.action, amount: choice.amount, moved: stackBefore - (state.stacks[pos] as bigint) });
    }
    state = dealPending(state, board, steps);
  }

  const scores = state.folded.map((folded, i) => (folded ? 0 : rank7([...(holes[i] as [number, number]), ...board])));
  const settled = settle(state, scores);
  const payouts = [...settled.payouts];
  steps.push({ t: "settle", payouts, rake: settled.rake, uncalled: settled.uncalled });
  return {
    steps,
    deck,
    pots: describePots(state.committed, state.folded, scores, payouts, settled.rake),
    rake: settled.rake,
    payouts,
    boardCount: state.boardCount,
    timeoutFolded,
    leaverSeat: leaverPos === null ? null : (state.seatNumbers[leaverPos] as number),
  };
}
