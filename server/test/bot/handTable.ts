// A hand in progress on the real engine, shown to a house bot as the server would publish it.
import {
  ActionKind,
  Phase,
  applyAction,
  applyDeal,
  legalActions,
  openHand,
  postBlind,
  type HandActionKind,
  type HandActionView,
  type HandState,
  type LegalActions,
  type PublicSeatView,
  type PublicTableState,
} from "@telcoinpoker/shared";
import type { Move } from "../../src/bot/strategy";

const SB = 50n;
export const BB = 100n;
const RULES = { smallBlind: "50", bigBlind: "100", minBuyIn: "2000", maxBuyIn: "10000", maxSeats: 6, rakeBps: 500, rakeCap: "200", actionSeconds: 45 };

/** The public state a client gets from the server, made from an engine state. Seat numbers equal positions. */
function publicState(s: HandState, board: readonly number[], actions: HandActionView[]): PublicTableState {
  const legal = legalActions(s) as LegalActions;
  const seats: PublicSeatView[] = s.stacks.map((stack, i) => ({
    seat: i, username: `p${i}`, country: "US", stack: String(stack), leaving: false, inHand: true, folded: s.folded[i] as boolean,
    allIn: stack === 0n && !s.folded[i], streetBet: String(s.streetCommitted[i]), committed: String(s.committed[i]), bot: false,
  }));
  return {
    table: 1, status: "running", haltReason: null, rules: RULES, houseBots: 1, seats, pending: [], lastResult: null, handsPlayed: 0,
    hand: {
      handId: "1", stage: "betting", buttonSeat: s.seatNumbers[s.buttonPos] as number,street: s.street, board: [...board], pot: String(s.committed.reduce((a, b) => a + b, 0n)),
      betToMatch: String(s.betToMatch), actions,
      turn: {
        seat: s.toAct as number, seq: s.nextSeq, deadlineMs: 0,
        legal: {
          fold: legal.fold, check: legal.check, call: legal.call === null ? null : String(legal.call),
          raiseMin: legal.raiseTo === null ? null : String(legal.raiseTo.min), raiseMax: legal.raiseTo === null ? null : String(legal.raiseTo.max),
        },
      },
    },
  };
}

/** A hand in progress on the real engine, with the action list the server would publish. */
export class Table {
  state: HandState;
  readonly actions: HandActionView[] = [];
  constructor(stacks: readonly bigint[], readonly board: readonly number[], prevButton: number | null = null, handFee = 0n) {
    const config = { smallBlind: SB, bigBlind: BB, rakeBps: 500, rakeCap: 200n, handFee };
    const small = postBlind(openHand(config, stacks.map((stack, seat) => ({ seat, stack })), prevButton));
    const big = postBlind(small.state);
    this.#note(-2, small.posted.pos, "smallBlind", small.posted.amount, small.posted.amount, 0);
    this.#note(-1, big.posted.pos, "bigBlind", big.posted.amount, big.posted.amount, 0);
    this.state = applyDeal(big.state, 0);
    this.#deal();
  }
  #note(seq: number, seat: number, kind: HandActionKind, amount: bigint, to: bigint, street: number): void {
    this.actions.push({ seq, seat, kind, street, amount: String(amount), to: String(to) });
  }
  #deal(): void {
    while (this.state.phase === Phase.AwaitDeal) this.state = applyDeal(this.state, this.state.street);
  }
  get turn(): number | null {
    return this.state.phase === Phase.Betting ? this.state.toAct : null;
  }
  get shown(): readonly number[] {
    return this.state.street === 0 ? [] : this.board.slice(0, this.state.street + 2);
  }
  view(): PublicTableState {
    return publicState(this.state, this.shown, [...this.actions]);
  }
  play(move: Move): void {
    const before = this.state;
    const pos = before.toAct as number;
    this.state = applyAction(before, { pos, action: move.action, amount: move.amount });
    const paid = (this.state.committed[pos] as bigint) - (before.committed[pos] as bigint);
    const base = (["fold", "check", "call", before.betToMatch === 0n ? "bet" : "raise"] as const)[move.action];
    const kind = paid > 0n && this.state.stacks[pos] === 0n ? "allIn" : base;
    this.#note(before.nextSeq, pos, kind, paid, (before.streetCommitted[pos] as bigint) + paid, before.street);
    this.#deal();
  }
}

export const fold: Move = { action: ActionKind.Fold, amount: 0n };
export const check: Move = { action: ActionKind.Check, amount: 0n };
export const call: Move = { action: ActionKind.Call, amount: 0n };
export const raise = (amount: bigint): Move => ({ action: ActionKind.RaiseTo, amount });
