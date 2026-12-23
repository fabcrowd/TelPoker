import type { HandResultView } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { resultLines } from "./resultLines";
import { readPots, type ServerPot } from "./serverFields";

const w = (n: number): string => (BigInt(n) * 10n ** 18n).toString();
const pot = (...winners: Array<[seat: number, amount: number]>): ServerPot => ({
  amount: w(winners.reduce((a, [, n]) => a + n, 0)),
  winners: winners.map(([seat, n]) => ({ seat, amount: w(n) })),
});
const result = (pots: ServerPot[]): HandResultView => ({ handId: "1", voided: false, board: [], seats: [], rake: "0", uncalled: "0", pots });
const format = (wei: string | bigint): string => String(BigInt(wei) / 10n ** 18n);

const perSeat = (pots: readonly ServerPot[]): Map<number, bigint> => {
  const sums = new Map<number, bigint>();
  for (const x of pots.flatMap((p) => p.winners)) sums.set(x.seat, (sums.get(x.seat) ?? 0n) + BigInt(x.amount));
  return sums;
};

describe("pots as shown", () => {
  it("shows two layers won by the same seat as one pot without a label", () => {
    expect(resultLines(result([pot([0, 150]), pot([0, 100])]), null, format)).toEqual(["Seat 1 wins 250"]);
  });

  it("keeps a main pot and a side pot with different winners", () => {
    expect(resultLines(result([pot([0, 150]), pot([2, 100])]), null, format)).toEqual(["Main pot: Seat 1 wins 150", "Side pot: Seat 3 wins 100"]);
  });

  it("merges two split pots of the same two seats, adding each seat's amounts, in either order of the winners", () => {
    expect(readPots(result([pot([0, 75], [2, 76]), pot([2, 50], [0, 51])]))).toEqual([pot([0, 126], [2, 126])]);
  });

  it("merges neighbours only", () => {
    expect(readPots(result([pot([0, 30]), pot([2, 20]), pot([0, 10])]))).toHaveLength(3);
  });

  it("changes no amount a seat receives, and not the result it was read from", () => {
    const sent = [pot([0, 75], [2, 75]), pot([0, 50], [2, 50]), pot([2, 40]), pot([2, 10])];
    const before = structuredClone(sent);
    const shown = readPots(result(sent))!;
    expect(shown).toHaveLength(2);
    expect(perSeat(shown)).toEqual(perSeat(before));
    expect(sent).toEqual(before);
  });
});
