// The practice table's transitions. Each returns a new state, or the same one when there is nothing it may do.
import {
  IllegalActionError,
  Phase,
  applyAction,
  applyDeal,
  blindAction,
  chooseTurn,
  deal,
  deriveDeck,
  describeAction,
  openHand,
  postBlind,
  thinkTime,
  type HandActionView,
  type HandState,
  type Move,
} from "@telcoinpoker/shared";
import { CONFIG, HERO_POS, MAX_BOT_DELAY_MS, PLAYERS, STARTING_STACK } from "./constants";
import { tableOf } from "./frame";
import { finishHand } from "./result";
import { bytes32For, rngFor } from "./rng";
import type { BotDecision, LiveHand, PracticeState } from "./types";

/** What a stream of randomness is for, so that no two uses share one. */
const DECK_STREAM = 1;
const BOT_STREAM = 2;

export function newPractice(seed: number): PracticeState {
  return { seed: seed >>> 0, handNo: 0, stacks: PLAYERS.map(() => STARTING_STACK), hand: null, lastResult: null, refilled: [] };
}

function botDecision(state: PracticeState, hand: LiveHand): BotDecision | null {
  const pos = hand.engine.toAct;
  if (pos === null) return null;
  const player = PLAYERS[pos];
  if (!player?.persona) return null;
  const rng = rngFor(state.seed, BOT_STREAM, state.handNo, hand.engine.nextSeq);
  const table = tableOf({ ...state, hand });
  const { move, turn } = chooseTurn(table, player.seat, hand.holes[pos] ?? null, rng, undefined, player.persona);
  return { move, delayMs: Math.min(MAX_BOT_DELAY_MS, thinkTime(turn, rng, player.persona.tempo)) };
}

/** Deals whatever is due, then either ends the hand or waits for the next player. */
function advance(state: PracticeState, engine: HandState, hand: Omit<LiveHand, "engine" | "result" | "bot">): PracticeState {
  let next = engine;
  while (next.phase === Phase.AwaitDeal) next = applyDeal(next, next.street);
  const live: LiveHand = { ...hand, engine: next, result: null, bot: null };
  if (next.phase !== Phase.AwaitSettle) return { ...state, hand: { ...live, bot: botDecision(state, live) } };
  const { result, stacks } = finishHand(state.handNo, live);
  return { ...state, stacks, hand: { ...live, result }, lastResult: result };
}

export function startHand(state: PracticeState): PracticeState {
  if (state.hand !== null && state.hand.result === null) return state;
  const refilled = PLAYERS.filter((_, pos) => state.stacks[pos] === 0n).map((p) => p.seat);
  const stacks = state.stacks.map((s) => (s === 0n ? STARTING_STACK : s));
  const handNo = state.handNo + 1;
  const previous = state.hand?.engine;
  let engine = openHand(
    CONFIG,
    PLAYERS.map((p, pos) => ({ seat: p.seat, stack: stacks[pos] as bigint })),
    previous === undefined ? null : (previous.seatNumbers[previous.buttonPos] as number),
  );
  const actions: HandActionView[] = [];
  while (engine.phase === Phase.Blinds) {
    const { state: posted, posted: blind } = postBlind(engine);
    actions.push(blindAction(engine.seatNumbers[blind.pos] as number, blind.kind, blind.amount));
    engine = posted;
  }
  const { holes, board } = deal(deriveDeck(bytes32For(state.seed, DECK_STREAM, handNo), []), PLAYERS.length);
  return advance({ ...state, handNo, stacks, refilled }, engine, { holes, fullBoard: board, actions });
}

/** Applies the move of whoever is to act; the engine throws on an illegal one. */
function act(state: PracticeState, hand: LiveHand, move: Move): PracticeState {
  const before = hand.engine;
  const after = applyAction(before, { pos: before.toAct as number, action: move.action, amount: move.amount });
  const actions = [...hand.actions, describeAction(before, after, move.action, false)];
  return advance(state, after, { holes: hand.holes, fullBoard: hand.fullBoard, actions });
}

export function heroActs(state: PracticeState, move: Move): PracticeState {
  const { hand } = state;
  if (hand === null || hand.result !== null || hand.engine.toAct !== HERO_POS) return state;
  try {
    return act(state, hand, move);
  } catch (error) {
    if (error instanceof IllegalActionError) return state;
    throw error;
  }
}

export function botActs(state: PracticeState): PracticeState {
  const { hand } = state;
  if (hand === null || hand.bot === null) return state;
  return act(state, hand, hand.bot.move);
}
