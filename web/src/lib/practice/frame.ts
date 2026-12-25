// What a page gets for one picture: the shape the table components draw, built from the practice state.
import {
  legalActions,
  publicHand,
  seatOverlays,
  type ActiveTurn,
  type PublicHandView,
  type PublicSeatView,
  type PublicTableState,
  type TableRulesView,
} from "@telcoinpoker/shared";
import { CONFIG, HERO_POS, HERO_SEAT, MAX_SEATS, PLAYERS, STARTING_STACK } from "./constants";
import type { LiveHand, PracticeFrame, PracticeState } from "./types";

const RULES: TableRulesView = {
  smallBlind: CONFIG.smallBlind.toString(),
  bigBlind: CONFIG.bigBlind.toString(),
  minBuyIn: STARTING_STACK.toString(),
  maxBuyIn: STARTING_STACK.toString(),
  maxSeats: MAX_SEATS,
  rakeBps: CONFIG.rakeBps,
  rakeCap: CONFIG.rakeCap.toString(),
  actionSeconds: 0,
  handFee: "0",
};

function activeTurn(hand: LiveHand): ActiveTurn | null {
  const legal = legalActions(hand.engine);
  if (hand.result !== null || legal === null || hand.engine.toAct === null) return null;
  const seat = hand.engine.seatNumbers[hand.engine.toAct] as number;
  // Nobody has a clock here. The wire shape requires a deadline; a rules' `actionSeconds` of 0 goes with it.
  return { seat, seq: hand.engine.nextSeq, legal, deadlineAt: 0, deadlineMs: 0 };
}

function handView(handNo: number, hand: LiveHand): PublicHandView {
  return publicHand({
    handId: BigInt(handNo),
    stage: hand.result === null ? "betting" : "settling",
    buttonSeat: hand.engine.seatNumbers[hand.engine.buttonPos] as number,
    engine: hand.engine,
    board: hand.fullBoard.slice(0, hand.engine.boardCount),
    turn: activeTurn(hand),
    actions: hand.actions,
    lastProgress: null,
  });
}

function seatViews(state: PracticeState): PublicSeatView[] {
  const overlays = state.hand === null ? new Map() : seatOverlays(state.hand.engine);
  return PLAYERS.map((player, pos) => {
    const o = overlays.get(player.seat);
    return {
      seat: player.seat,
      username: player.username,
      country: "",
      portrait: null,
      stack: (o?.stack ?? (state.stacks[pos] as bigint)).toString(),
      leaving: false,
      inHand: o !== undefined,
      folded: o?.folded ?? false,
      allIn: o?.allIn ?? false,
      streetBet: (o?.streetBet ?? 0n).toString(),
      committed: (o?.committed ?? 0n).toString(),
      bot: player.persona !== null,
    };
  });
}

export function tableOf(state: PracticeState): PublicTableState {
  return {
    table: 0,
    status: "running",
    haltReason: null,
    rules: RULES,
    houseBots: PLAYERS.length - 1,
    seats: seatViews(state),
    pending: [],
    holds: [],
    claims: [],
    hand: state.hand === null ? null : handView(state.handNo, state.hand),
    lastResult: state.lastResult,
    handsPlayed: state.hand !== null && state.hand.result === null ? state.handNo - 1 : state.handNo,
  };
}

export function frame(state: PracticeState): PracticeFrame {
  const table = tableOf(state);
  const turn = table.hand?.turn ?? null;
  const cards = state.hand?.holes[HERO_POS];
  return {
    table,
    mySeat: HERO_SEAT,
    hole: cards === undefined ? null : { handId: String(state.handNo), seat: HERO_SEAT, cards: [cards[0], cards[1]] },
    turn: turn?.seat === HERO_SEAT ? turn : null,
    toAct: turn?.seat ?? null,
    botDelayMs: state.hand?.bot?.delayMs ?? null,
    actions: table.hand?.actions ?? [],
    result: state.hand?.result ?? null,
    refilled: [...state.refilled],
    canStart: state.hand === null || state.hand.result !== null,
  };
}
