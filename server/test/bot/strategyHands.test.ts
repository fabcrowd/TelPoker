// Whole hands of the house bots on the real engine: every move is legal, every hand ends, and the cards pay off.
import { decide, mulberry, rank7, settle, type PublicTableState } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { chooseMove, type Move } from "../../src/bot/strategy";
import { BB, Table, call, check, fold, raise } from "./handTable";

/** Fewer samples than in play keep these tests quick. */
const TRIALS = 120;

/** The policy the bots had before: it never looked at the cards. */
function oldMove(s: PublicTableState, rng: () => number): Move {
  const legal = s.hand?.turn?.legal;
  if (!legal) throw new Error("no turn");
  const d = decide({
    plan: "calm", boardCount: s.hand?.board.length ?? 0, legal: { fold: legal.fold, check: legal.check, call: legal.call !== null, raise: legal.raiseMin !== null },
    isShort: false, anyAllIn: false, raisedOver: false, timeoutDone: false, isLeaver: false, roll: rng(),
  });
  if (d.kind === "raise") return raise(BigInt(legal.raiseMin as string));
  return d.kind === "check" ? check : d.kind === "call" ? call : fold;
}

describe("whole hands on the engine", () => {
  const shuffled = (rng: () => number): number[] => {
    const deck = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
    }
    return deck;
  };

  /** Plays one hand and returns each seat's result. The engine throws on any illegal move. */
  function playHand(stacks: readonly bigint[], prevButton: number, rng: () => number, isBot: (seat: number) => boolean, rightCards = true): bigint[] {
    const deck = shuffled(rng);
    const holes = stacks.map((_, i) => [deck[2 * i], deck[2 * i + 1]] as [number, number]);
    const t = new Table(stacks, deck.slice(20, 25), prevButton);
    const seen = (seat: number) => (rightCards ? holes[seat] : [deck[40 + 2 * seat], deck[41 + 2 * seat]]) as [number, number];
    for (let moves = 0; t.turn !== null; moves++) {
      if (moves > 200) throw new Error("the hand does not end");
      const seat = t.turn;
      t.play(isBot(seat) ? chooseMove(t.view(), seat, seen(seat), rng, TRIALS) : oldMove(t.view(), rng));
    }
    const scores = t.state.folded.map((f, i) => (f ? 0 : rank7([...(holes[i] as [number, number]), ...t.board])));
    const { payouts } = settle(t.state, scores);
    return payouts.map((p, i) => p - (t.state.committed[i] as bigint));
  }

  it("makes only legal moves with two to six players and uneven stacks", () => {
    const rng = mulberry(11);
    for (let n = 0; n < 60; n++) {
      const players = 2 + (n % 5);
      const stacks = Array.from({ length: players }, () => BigInt(120 + Math.floor(rng() * 10_000)));
      playHand(stacks, n % players, rng, () => true);
    }
  }, 120_000);

  /** Seat 0 against the old policy, over the same deals each time. */
  const result = (rightCards: boolean): number => {
    const HANDS = 400;
    let won = 0n;
    for (let n = 0; n < HANDS; n++) won += playHand([6_000n, 6_000n], n % 2, mulberry(1_000 + n), (seat) => seat === 0, rightCards)[0] as bigint;
    return (Number(won) / Number(BB) / HANDS) * 100;
  };

  it("wins with its cards what it loses with somebody else's", () => {
    // Aggression alone also beats the old policy, so the control is the same strategy shown two wrong cards.
    expect(result(true)).toBeGreaterThan(50);
    expect(result(false)).toBeLessThan(0);
  }, 120_000);
});
