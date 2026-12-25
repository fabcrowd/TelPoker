import type { HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { whyWon } from "./whyWon";

const RANKS = "23456789TJQKA";
const SUITS = "cdhs";
const card = (text: string): number => SUITS.indexOf(text[1]!) * 13 + RANKS.indexOf(text[0]!);
const cards = (text: string): number[] => text.split(" ").map(card);
const BANNED = /\b(chain|contract|verify|operator|tel|provably|trustless|gasless)\b/i;

interface Player {
  /** Null for a mucked hand, which the page is not given. */
  hole: string | null;
  folded?: boolean;
}

const NAMES = ["You", "Ada", "Max"];

/** A finished hand between You (seat 0), Ada (1) and Max (2); `pots` lists the winning seats of each pot. */
function result(board: string, players: Player[], pots: number[][]): HandResultView {
  return {
    handId: "1",
    voided: false,
    board: cards(board),
    rake: "0",
    uncalled: "0",
    pots: pots.map((winners) => ({ amount: "100", winners: winners.map((seat) => ({ seat, amount: "100" })) })),
    seats: players.map((p, seat) => {
      const hole = p.hole === null ? null : (cards(p.hole) as [number, number]);
      const folded = p.folded === true;
      return { seat, username: NAMES[seat]!, bot: seat > 0, folded, hole, shown: [hole !== null && !folded, hole !== null && !folded], committed: "100", payout: "0" };
    }),
  };
}

const say = (value: HandResultView): string | null => whyWon(value, 0);
/** You against Ada, on one pot. */
const duel = (board: string, mine: string, ada: string, winners: number[]): string | null => say(result(board, [{ hole: mine }, { hole: ada }], [winners]));

describe("why the hand was won", () => {
  it.each([
    ["a higher kind", "Ks 8d 5c 3h 2s", "Kd 4c", "Kh 8c", [1], "Ada's two pair beats your pair."],
    ["a higher pair", "Ks 9d 5c 3h 2s", "9c 4c", "Kh 7c", [1], "Ada's pair of kings beats your pair of nines."],
    ["a higher second pair", "Ks 9d 5c 3h 2s", "Kd 3c", "Kh 5d", [1], "Ada's two pair, kings and fives, beats your two pair, kings and threes."],
    ["a kicker", "Ks 9d 5c 3h 2s", "Kd Tc", "Kh Ac", [1], "You both have a pair of kings. Ada's ace beats your ten."],
    ["a kicker beside two pair", "Ks Kd 8c 8h 2s", "Tc 3d", "Ac 4d", [1], "You both have two pair, kings and eights. Ada's ace beats your ten."],
    ["a lower flush card", "Ah 9h 5h 3c 2d", "Th 4h", "Jh 4h", [1], "You both have a flush, ace high. Ada's jack beats your ten."],
    ["the wheel against a higher straight", "3c 4d 5h Ks Qd", "Ac 2d", "2c 6d", [1], "Ada's straight, six high, beats your straight, five high."],
    ["high cards", "Ks 9d 5c 3h 2s", "Qd 7c", "Ad 7d", [1], "Ada's ace high beats your king high."],
    ["you win by a kind", "Ah 9h 5h 9c 2d", "Th 4h", "Ac 3d", [0], "Your flush beats Ada's two pair."],
    ["you win by a kicker", "Ks 9d 5c 3h 2s", "Kd Ac", "Kh Tc", [0], "You both have a pair of kings. Your ace beats Ada's ten."],
    ["you win with the wheel", "3c 4d 5h Ks Qd", "Ac 2d", "Kc 9d", [0], "Your straight beats Ada's pair."],
  ])("%s", (_name, board, mine, ada, winners, line) => {
    expect(duel(board, mine, ada, winners)).toBe(line);
    expect(line).not.toMatch(BANNED);
  });

  it("compares with the best losing hand that was shown", () => {
    expect(say(result("Ks 9d 5c 3h 2s", [{ hole: "Kd Ac" }, { hole: "Qh 7c" }, { hole: "Kh Tc" }], [[0]]))).toBe("You both have a pair of kings. Your ace beats Max's ten.");
  });

  it("names everyone who splits the pot with you", () => {
    expect(duel("Ks Qd Jc Th 9s", "2c 3d", "2d 3c", [0, 1])).toBe("You and Ada have the same hand and split the pot.");
    expect(say(result("Ks Qd Jc Th 9s", [{ hole: "2c 3d" }, { hole: "2d 3c" }, { hole: "4c 5d" }], [[0, 1, 2]]))).toBe("You, Ada and Max have the same hand and split the pot.");
  });

  it("says nothing when you win one pot and not another", () => {
    const players = [{ hole: "Kd Ac" }, { hole: "9c 9h" }, { hole: "Kh Tc" }];
    expect(say(result("Ks 9d 5c 3h 2s", players, [[1], [0]]))).toBeNull();
    expect(say(result("Ks 9d 5c 3h 2s", players, [[0], [2]]))).toBeNull();
  });

  it("says why you won without a showdown, and nothing when you folded", () => {
    const folded = { hole: null, folded: true };
    expect(say(result("", [{ hole: "Kd Ac" }, folded, folded], [[0]]))).toBe("Everyone else folded, so you win without showing your cards.");
    expect(say(result("", [{ hole: "Kd Ac", folded: true }, { hole: null }, folded], [[1]]))).toBeNull();
    expect(say(result("Ks 9d 5c 3h 2s", [{ hole: "Kd Ac", folded: true }, { hole: "9c 9h" }, { hole: "Kh Tc" }], [[1]]))).toBeNull();
  });

  it("says nothing when the beaten hands stayed face down", () => {
    expect(say(result("Ks 9d 5c 3h 2s", [{ hole: "Kd Ac" }, { hole: null }], [[0]]))).toBeNull();
  });
});
