import type { HandActionView, HandResultView, HandState, Move, PublicTableState, TurnView } from "@telcoinpoker/shared";

export type Cards = [number, number];

export interface BotDecision {
  readonly move: Move;
  readonly delayMs: number;
}

export interface LiveHand {
  /** Once the hand has ended this is the engine before the settle: the stage moves the pot to the winners itself. */
  readonly engine: HandState;
  /** Every player's cards, by position. A page gets cards through `frame` only. */
  readonly holes: readonly Cards[];
  /** All five cards to come; `engine.boardCount` of them are dealt. */
  readonly fullBoard: readonly number[];
  readonly actions: readonly HandActionView[];
  readonly result: HandResultView | null;
  /** The computer player's move, decided when its turn starts. */
  readonly bot: BotDecision | null;
}

export interface PracticeState {
  readonly seed: number;
  readonly handNo: number;
  /** By player, between hands: after the payouts of the last hand. */
  readonly stacks: readonly bigint[];
  readonly hand: LiveHand | null;
  readonly lastResult: HandResultView | null;
  /** Seats that were refilled at the start of this hand. */
  readonly refilled: readonly number[];
}

/** The same shape as the `OwnHole` the table page reads from its socket, without the salt. */
export interface PracticeHole {
  handId: string;
  seat: number;
  cards: Cards;
}

export interface PracticeFrame {
  table: PublicTableState;
  mySeat: number;
  hole: PracticeHole | null;
  /** The visitor's turn with its legal actions; null at any other time. */
  turn: TurnView | null;
  /** The seat whose turn it is. */
  toAct: number | null;
  /** How long a page waits before `botActs`; null unless a computer player is to act. */
  botDelayMs: number | null;
  /** The confirmed steps of the hand on the table. */
  actions: HandActionView[];
  /** The result of the hand on the table once it has ended, else null. */
  result: HandResultView | null;
  refilled: number[];
  /** True when `startHand` will deal. */
  canStart: boolean;
}
