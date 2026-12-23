import { rank7, type HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { bestFive, winningCards } from "./bestFive";
import { inBigBlinds, isBigPot, payoutChips } from "./chipScale";
import { heldAmounts } from "./heldResult";
import { resultLines } from "./resultLines";

// Card: rank = card % 13 (0 = two ... 12 = ace), suit = floor(card / 13): clubs, diamonds, hearts, spades.
const C = 0;
const D = 13;
const H = 26;
const S = 39;
const sorted = (cards: readonly number[] | null): number[] => [...(cards ?? [])].sort((a, b) => a - b);

describe("bestFive", () => {
  it("picks the two pair and the best kicker", () => {
    // K9 on 9 8 K 2 6: kings and nines, eight kicker.
    expect(sorted(bestFive([D + 7, S + 11], [C + 7, S + 6, C + 11, S + 0, S + 4]))).toEqual(sorted([D + 7, S + 11, C + 7, C + 11, S + 6]));
  });
  it("picks the five highest cards of the flush suit", () => {
    expect(sorted(bestFive([H + 12, H + 2], [H + 10, H + 5, H + 7, H + 0, C + 12]))).toEqual(sorted([H + 12, H + 10, H + 7, H + 5, H + 2]));
  });
  it("picks the wheel, with the ace low", () => {
    expect(sorted(bestFive([C + 12, D + 0], [H + 1, S + 2, C + 3, D + 9, H + 11]))).toEqual(sorted([C + 12, D + 0, H + 1, S + 2, C + 3]));
  });
  it("uses the board alone when the hole cards add nothing", () => {
    const board = [C + 8, D + 9, H + 10, S + 11, C + 12];
    expect(sorted(bestFive([D + 0, H + 1], board))).toEqual(sorted(board));
    // A hole card that only equals a board card does not replace it.
    expect(sorted(bestFive([D + 8, H + 1], board))).toEqual(sorted(board));
  });
  it("always scores what the shared ranking scores, and needs a full board", () => {
    const hole = [C + 3, C + 5];
    const board = [C + 4, D + 6, H + 7, S + 7, C + 12];
    expect(rank7(bestFive(hole, board)!)).toBe(rank7([...hole, ...board]));
    expect(bestFive(hole, board.slice(0, 4))).toBeNull();
  });
});

const seat = (n: number, over: Partial<HandResultView["seats"][number]> = {}): HandResultView["seats"][number] => ({ seat: n, username: `p${n}`, folded: false, hole: null, committed: "0", payout: "0", bot: false, ...over });
const result = (over: Partial<HandResultView>): HandResultView => ({ handId: "9", voided: false, board: [], rake: "0", uncalled: "0", seats: [], ...over });

describe("winningCards", () => {
  const board = [C + 0, D + 5, H + 7, S + 9, C + 11];
  it("holds the winner's five and never the loser's hole cards", () => {
    const cards = winningCards(result({ board, seats: [seat(0, { hole: [D + 11, H + 1], payout: "8" }), seat(1, { hole: [D + 9, H + 2] })] }));
    expect(cards?.size).toBe(5);
    expect(cards?.has(D + 11)).toBe(true);
    expect(cards?.has(C + 11)).toBe(true);
    expect(cards?.has(D + 9)).toBe(false);
  });
  it("joins both winners' cards in a split", () => {
    const cards = winningCards(result({ board, seats: [seat(0, { hole: [D + 11, H + 1], payout: "4" }), seat(1, { hole: [H + 11, H + 2], payout: "4" })] }));
    expect(cards?.has(D + 11) && cards.has(H + 11)).toBe(true);
    expect(cards?.size).toBe(6);
  });
  it("goes by the pots, so a seat that only got its uncalled chips back does not light up", () => {
    const pots = [{ amount: "8", winners: [{ seat: 0, amount: "8" }] }];
    const cards = winningCards(result({ board, pots, uncalled: "3", seats: [seat(0, { hole: [D + 11, H + 1], payout: "8" }), seat(1, { hole: [D + 9, H + 2], payout: "3" })] }));
    expect(cards?.has(D + 9)).toBe(false);
  });
  it("is null without a full board, and after a void", () => {
    const seats = [seat(0, { hole: [D + 11, H + 1], payout: "8" })];
    expect(winningCards(result({ board: board.slice(0, 3), seats }))).toBeNull();
    expect(winningCards(result({ board, seats, voided: true }))).toBeNull();
  });
});

describe("heldAmounts", () => {
  it("one pot: the pot is empty and the whole payout is on the seat", () => {
    const held = heldAmounts(result({ pots: [{ amount: "190", winners: [{ seat: 0, amount: "190" }] }], seats: [seat(0, { payout: "190" }), seat(1)] }), 0);
    expect(held?.pot).toBe(0n);
    expect(held?.paid.get(0)).toBe(190n);
    expect(held?.paid.has(1)).toBe(false);
  });
  it("two pots: each seat grows as its pot is awarded, and the uncalled part is back from the start", () => {
    const r = result({
      pots: [{ amount: "300", winners: [{ seat: 1, amount: "300" }] }, { amount: "400", winners: [{ seat: 2, amount: "400" }] }],
      uncalled: "50",
      seats: [seat(1, { payout: "300" }), seat(2, { payout: "450" })],
    });
    expect(heldAmounts(r, 1)).toEqual({ pot: 400n, paid: new Map([[1, 300n], [2, 50n]]) });
    expect(heldAmounts(r, 2)).toEqual({ pot: 0n, paid: new Map([[1, 300n], [2, 450n]]) });
  });
  it("leaves a voided hand alone", () => {
    expect(heldAmounts(result({ voided: true, seats: [seat(0, { payout: "5" })] }), 0)).toBeNull();
  });
});

describe("the result line", () => {
  it("names no main pot when there is only one", () => {
    expect(resultLines(result({ pots: [{ amount: (10n ** 18n).toString(), winners: [{ seat: 1, amount: (10n ** 18n).toString() }] }], seats: [seat(1)] }), null)).toEqual(["p1 wins 1.00"]);
  });
});

describe("chip scale in big blinds", () => {
  const bb = 10n ** 15n;
  it("measures an amount in big blinds at any stake", () => {
    expect(inBigBlinds(3n * bb + bb / 2n, bb)).toBe(3.5);
    expect(inBigBlinds(5n, 0n)).toBe(0);
  });
  it("calls a pot big from 100 big blinds (UI-DESIGN 7)", () => {
    expect(isBigPot(100n * bb, bb)).toBe(true);
    expect(isBigPot(100n * bb - 1n, bb)).toBe(false);
    expect(isBigPot(100n * 10n ** 18n, 10n ** 19n)).toBe(false);
  });
  it("sends four to six chips to a winner", () => {
    expect([1n, 10n, 100n, 5000n].map((n) => payoutChips(n * bb, bb))).toEqual([4, 5, 6, 6]);
  });
});
