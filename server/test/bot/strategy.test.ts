// How a house bot plays its cards: single spots with a known right answer. Whole hands are in strategyHands.test.ts.
import { ActionKind, mulberry, type HandActionKind, type HandActionView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { PERSONAS } from "../../src/bot/persona";
import { chooseMove, dealer, equity, handPercentile, readOpponent, type Move } from "../../src/bot/strategy";
import { BB, Table, call, check, fold, raise } from "./handTable";

/** "As" and the like to the protocol's card number. */
const card = (text: string): number => "23456789TJQKA".indexOf(text[0] as string) + 13 * "cdhs".indexOf(text[1] as string);
const cards = (text: string): number[] => text.split(" ").map(card);
const hole = (text: string): [number, number] => cards(text) as [number, number];

const BOARD = cards("Kh 8s 3c 2d Jc");
/** The bot's answer in this spot, asked with several seeds. */
const answers = (t: Table, cardsHeld: string): Move[] =>
  Array.from({ length: 8 }, (_, i) => chooseMove(t.view(), t.turn as number, hole(cardsHeld), mulberry(i + 1), 300));
const kinds = (moves: Move[]): number[] => [...new Set(moves.map((m) => m.action))].sort();

describe("starting hands", () => {
  it("ranks the best first and the worst last", () => {
    const order = ["As Ah", "Qs Qh", "As Ks", "9s 9h", "Qs Jh", "9s 4h", "7s 2h"].map((h) => handPercentile(...hole(h)));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(order[0]).toBe(0);
    expect(order.at(-1)).toBeGreaterThan(0.85);
  });
});

describe("dealing the unknown cards", () => {
  it("never deals a card twice, however often an opponent's hand is drawn again", () => {
    const [mine, board] = [hole("7h 5h"), cards("Kh 8h 3c")];
    const next = dealer(mine, board, [{ range: 0.15, strength: 4 }, { range: 0.4, strength: 3 }, { range: 1, strength: 1 }], mulberry(3));
    for (let i = 0; i < 2_000; i++) {
      const deal = next();
      const all = [...mine, ...deal.board, ...deal.hands.flat()];
      expect(deal.board.slice(0, 3)).toEqual(board);
      if (all.length !== 13 || new Set(all).size !== 13) throw new Error(`deal ${i}: ${all.join(" ")}`);
    }
  });
});

describe("equity", () => {
  const any = { range: 1, strength: 1 };
  const eq = (h: string, b: string, reads = [any]) => equity(hole(h), b === "" ? [] : cards(b), reads, mulberry(7), 4_000);

  it("matches known all-in figures", () => {
    // Against one random hand: aces 85.2%, 7-2 offsuit 34.6%. Against two: aces 73.4%.
    expect(eq("As Ah", "")).toBeCloseTo(0.852, 1);
    expect(Math.abs(eq("7s 2h", "") - 0.346)).toBeLessThan(0.03);
    expect(Math.abs(eq("As Ah", "", [any, any]) - 0.734)).toBeLessThan(0.03);
  });

  it("is certain with the nuts and a half with a board everybody plays", () => {
    expect(eq("As Ks", "Qs Js Ts 2d 3h")).toBe(1);
    expect(eq("2c 3d", "As Ks Qs Js Ts")).toBe(0.5);
  });

  it("falls when the opponent has shown strength", () => {
    const board = "Kh 8s 3c";
    expect(eq("Ks 9h", board, [{ range: 0.4, strength: 3 }])).toBeLessThan(eq("Ks 9h", board) - 0.1);
  });
});

describe("reading opponents", () => {
  const a = (seq: number, seat: number, street: number, kind: HandActionKind, to: number): HandActionView => ({ seq, seat, street, kind, amount: String(to), to: String(to) });
  const blinds = [a(-2, 0, 0, "smallBlind", 50), a(-1, 1, 0, "bigBlind", 100)];

  it("narrows the range with each show of strength", () => {
    const range = (...more: HandActionView[]) => readOpponent(0, [...blinds, ...more], BB).range;
    const none = range();
    const limp = range(a(0, 0, 0, "call", 100));
    const raised = range(a(0, 0, 0, "raise", 250));
    const again = range(a(0, 1, 0, "raise", 250), a(1, 0, 0, "raise", 750));
    expect(none).toBe(1);
    expect([none, limp, raised, again]).toEqual([none, limp, raised, again].sort((x, y) => y - x));
  });

  it("takes a call of the blind for a call when the big blind was short", () => {
    const short = [a(-2, 0, 0, "smallBlind", 50), a(-1, 1, 0, "bigBlind", 60), a(0, 2, 0, "call", 100)];
    expect(readOpponent(2, short, BB)).toEqual(readOpponent(2, [...blinds, a(0, 2, 0, "call", 100)], BB));
  });

  it("takes a bet the size of the pot for more strength than a small one", () => {
    const strength = (bet: number) => readOpponent(0, [...blinds, a(0, 0, 1, "bet", bet)], BB).strength;
    expect([strength(50), strength(150)]).toEqual([2, 3]);
  });

  it("takes an all-in for a raise only when it raised the price", () => {
    const shove = readOpponent(0, [...blinds, a(0, 0, 0, "allIn", 2_000)], BB);
    const calledOff = readOpponent(0, [...blinds, a(0, 1, 0, "raise", 2_000), a(1, 0, 0, "allIn", 1_500)], BB);
    expect(shove.range).toBeLessThan(calledOff.range);
    expect(readOpponent(1, [...blinds, a(0, 1, 1, "bet", 100), a(1, 1, 2, "allIn", 900)], BB).strength).toBeGreaterThan(readOpponent(1, [...blinds, a(0, 1, 1, "bet", 100)], BB).strength);
  });
});

describe("spots", () => {
  it("before the flop heads-up: raises aces, folds weak hands to an all-in and calls it with aces", () => {
    const open = new Table([6_000n, 6_000n], BOARD);
    expect(kinds(answers(open, "As Ah"))).toEqual([ActionKind.RaiseTo]);
    open.play(raise(6_000n));
    expect(kinds(answers(open, "7s 2h"))).toEqual([ActionKind.Fold]);
    expect(kinds(answers(open, "Js 5h"))).toEqual([ActionKind.Fold]);
    expect(kinds(answers(open, "As Ah"))).toEqual([ActionKind.Call]);
  });

  it("weighs the price of a 100 big blind shove even with a hand it would raise", () => {
    const t = new Table([10_000n, 10_000n], BOARD);
    t.play(raise(10_000n));
    for (const h of ["Jh 9h", "Th 9h", "Jh Th"]) expect(kinds(answers(t, h)), h).toEqual([ActionKind.Fold]);
    for (const h of ["As Ah", "Ks Kh", "As Kh"]) expect(kinds(answers(t, h)), h).toEqual([ActionKind.Call]);
  });

  it.each([[10_000n, 4_000n], [10_000n, 1_100n], [3_000n, 1_000n]])("with stacks of %s and a raise to %s, does not play for its stack with a light hand", (stack, bet) => {
    const t = new Table([stack, stack], BOARD);
    t.play(raise(bet));
    expect(kinds(answers(t, "Jh 9h"))).not.toContain(ActionKind.RaiseTo);
    expect(kinds(answers(t, "As Ah"))).toEqual([ActionKind.RaiseTo]);
  });

  it("folds a poor hand first to act at a full table, and opens a good one to a normal size", () => {
    const t = new Table(Array<bigint>(6).fill(6_000n), BOARD);
    expect(kinds(answers(t, "9s 4h"))).toEqual([ActionKind.Fold]);
    // 2.5 to 4 big blinds, on a whole or half big blind.
    expect(answers(t, "As Kh").every((m) => m.action === ActionKind.RaiseTo && m.amount >= 250n && m.amount <= 400n && m.amount % 50n === 0n)).toBe(true);
  });

  it("never folds when a check is free", () => {
    const t = new Table([6_000n, 6_000n], BOARD);
    t.play(call);
    expect(kinds(answers(t, "7s 2h"))).toEqual([ActionKind.Check]);
  });

  /** Heads-up, a raised pot of 600 on K-8-3, the first player to act. */
  const flop = (): Table => {
    const t = new Table([6_000n, 6_000n], BOARD);
    t.play(raise(300n));
    t.play(call);
    return t;
  };

  it("bets a set for value; facing a big bet it folds nothing-hands and raises the set", () => {
    const t = flop();
    // Out of position the caller checks to the raiser, who bets the set unless it traps.
    t.play(check);
    const bets = answers(t, "8c 8h").filter((m) => m.action === ActionKind.RaiseTo);
    expect(bets.length).toBeGreaterThanOrEqual(6);
    expect(bets.every((m) => m.amount >= 150n && m.amount <= 900n)).toBe(true);
    t.play(raise(600n));
    expect(kinds(answers(t, "6s 5h"))).toEqual([ActionKind.Fold]);
    expect(kinds(answers(t, "8c 8h"))).toEqual([ActionKind.RaiseTo]);
  });

  it("follows the price: the same draw calls a small bet and folds to an all-in", () => {
    const at = (bet: bigint): Table => {
      const t = new Table([6_000n, 6_000n], cards("Kh 8h 3c 2d Jc"));
      t.play(raise(300n));
      t.play(call);
      t.play(raise(bet));
      return t;
    };
    // At the small price it calls, or raises as a semi-bluff; it never gives the draw up.
    const small = answers(at(100n), "7h 5h");
    expect(kinds(small)).not.toContain(ActionKind.Fold);
    expect(small.filter((m) => m.action === ActionKind.Call).length).toBeGreaterThanOrEqual(5);
    expect(kinds(answers(at(5_700n), "7h 5h"))).toEqual([ActionKind.Fold]);
  });

  it("counts only the chips it can win when a bigger stack bets more than it has", () => {
    // The caller has 200 left after the flop call of 300: the price is 200 into 800, whatever the other side bets.
    const t = new Table([6_000n, 500n], BOARD);
    t.play(raise(300n));
    t.play(call);
    const bettor = t.turn as number;
    if (t.state.stacks[bettor] === 200n) t.play(check);
    const small = new Table([6_000n, 500n], BOARD);
    small.play(raise(300n));
    small.play(call);
    if (small.state.stacks[small.turn as number] === 200n) small.play(check);
    t.play(raise(5_700n));
    small.play(raise(200n));
    for (const h of ["9s 9h", "Ks 2h", "6s 5h"]) expect(answers(t, h), h).toEqual(answers(small, h));
    expect(kinds(answers(t, "Ks 2h"))).toEqual([ActionKind.Call]);
  });

  /** The moves of every personality in this spot, over several seeds. */
  const everyone = (t: Table, cardsHeld: string): Move[] =>
    Object.values(PERSONAS).flatMap((persona) => Array.from({ length: 10 }, (_, i) => chooseMove(t.view(), t.turn as number, hole(cardsHeld), mulberry(i + 1), 100, persona)));

  /** Heads-up, limped, checked to the river, where the first to act bets `bet`. */
  const river = (board: string, bet: bigint, stacks = 10_000n): Table => {
    const t = new Table([stacks, stacks], cards(board));
    t.play(call);
    t.play(check);
    for (let i = 0; i < 4; i++) t.play(check);
    t.play(raise(bet));
    return t;
  };

  it.each([200n, 9_900n])("never folds a hand that cannot lose: the board plays the nuts against a river bet of %s", (bet) => {
    expect(kinds(everyone(river("As Ks Qs Js Ts", bet), "2c 3d"))).not.toContain(ActionKind.Fold);
  });

  it("weighs the price of a short all-in over its own open", () => {
    const t = new Table([10_000n, 10_000n, 300n, 10_000n, 10_000n, 10_000n], BOARD);
    t.play(raise(250n));
    while (t.turn !== 2) t.play(fold);
    t.play(raise(300n));
    while ((t.turn as number) !== 3) t.play(fold);
    // 50 to call into 600.
    for (const h of ["Kc Jd", "Th 9h", "5c 5d"]) expect(kinds(everyone(t, h)), h).toEqual([ActionKind.Call]);
  });

  it("weighs the price when its own stack is short: a big blind with 30 left calls", () => {
    const t = new Table([10_000n, 130n], BOARD);
    t.play(raise(250n));
    expect(kinds(everyone(t, "8c 4d"))).toEqual([ActionKind.Call]);
  });

  it("does not raise a low one-card flush, nor call a big raise with it; the nut flush raises", () => {
    const t = river("Ah Kh 9h 4h 2c", 200n, 100_000n);
    expect(kinds(everyone(t, "3h 8c"))).not.toContain(ActionKind.RaiseTo);
    expect(kinds(everyone(t, "Qh 8c"))).toContain(ActionKind.RaiseTo);
    t.play(raise(800n));
    t.play(raise(3_000n));
    expect(kinds(everyone(t, "3h 8c"))).toEqual([ActionKind.Fold]);
    // Many estimates on the engine's ranking: past the default limit when the whole suite loads the machine.
  }, 60_000);

  it("without its cards it checks when free and folds otherwise", () => {
    const t = new Table([6_000n, 6_000n], BOARD);
    expect(chooseMove(t.view(), t.turn as number, null, mulberry(1))).toEqual(fold);
    t.play(call);
    expect(chooseMove(t.view(), t.turn as number, null, mulberry(1))).toEqual(check);
  });
});
