// What counts for the leaderboard: only chips that moved between people (stats/people.ts).
import { computePayouts, rank7 } from "@telcoinpoker/shared";
import { describe, expect, it } from "vitest";
import { peopleNets } from "../src/stats/people";
import { createRng, generateHand } from "../src/stats/synthetic";
import type { HandRecord } from "../src/stats/types";
import { addr } from "./helpers";

const A = addr(1), B = addr(2), BOT = addr(9);
// Board 2c 7d 9h Js Qc (no straight or flush for the hands below), so the pairs decide.
const BOARD = [0, 18, 33, 48, 10];
const ACES: [number, number] = [12, 25];
const KINGS: [number, number] = [11, 24];
const THREES: [number, number] = [1, 14];

interface Spec {
  player: `0x${string}`;
  committed: bigint;
  folded?: boolean;
  cards?: [number, number];
}

/** A hand settled by the engine's own pot rules. `committed` holds no uncalled chips. */
function hand(specs: Spec[], rakeBps = 0, board: number[] = BOARD): HandRecord & { board: number[]; holes: Map<number, [number, number]> } {
  const cards = specs.map((s, i) => s.cards ?? ([2 + i, 15 + i] as [number, number]));
  const { payouts, rake } = computePayouts({
    committed: specs.map((s) => s.committed),
    folded: specs.map((s) => s.folded === true),
    scores: cards.map((c) => rank7([...c, ...board])),
    rakeBps,
    rakeCap: 10n ** 30n,
    flopDealt: true,
  });
  return {
    handId: "p",
    tableId: "t",
    endedAt: new Date(),
    bigBlindWei: 10n,
    lastStreetDealt: "river",
    seats: specs.map((s, seat) => ({ seat, player: s.player })),
    actions: [],
    showdownSeats: specs.filter((s) => s.folded !== true).length > 1 ? specs.flatMap((s, seat) => (s.folded === true ? [] : [seat])) : [],
    results: specs.map((s, seat) => ({ seat, committedWei: s.committed, collectedWei: payouts[seat] as bigint })),
    rakeWei: rake,
    board,
    holes: new Map(cards.map((c, seat) => [seat, c])),
  };
}

const nets = (h: Parameters<typeof peopleNets>[0], bots: string[] = []): (bigint | null)[] =>
  peopleNets(h, new Set(bots)).map((p) => p?.netWei ?? null);

describe("chips between people", () => {
  it("counts nothing heads-up with a bot, whoever wins, with or without rake", () => {
    for (const rake of [0, 500]) {
      expect(nets(hand([{ player: A, committed: 1000n, cards: ACES }, { player: BOT, committed: 1000n, cards: KINGS }], rake), [BOT])).toEqual([0n, null]);
      expect(nets(hand([{ player: A, committed: 1000n, cards: KINGS }, { player: BOT, committed: 1000n, cards: ACES }], rake), [BOT])).toEqual([0n, null]);
    }
  });

  it("gives a winner of the whole pot only the person's chips", () => {
    const h = hand([{ player: A, committed: 100n, cards: ACES }, { player: B, committed: 100n, cards: KINGS }, { player: BOT, committed: 100n, cards: THREES }]);
    expect(nets(h, [BOT])).toEqual([100n, -100n, null]);
  });

  it("does not count what people lose to a bot", () => {
    const h = hand([{ player: A, committed: 100n, cards: KINGS }, { player: B, committed: 100n, cards: THREES }, { player: BOT, committed: 100n, cards: ACES }]);
    expect(nets(h, [BOT])).toEqual([0n, 0n, null]);
  });

  it("follows side pots: the main pot from a person and a bot, the side pot from the bot", () => {
    const h = hand([{ player: A, committed: 100n, cards: ACES }, { player: B, committed: 300n, cards: KINGS }, { player: BOT, committed: 300n, cards: THREES }]);
    expect(nets(h, [BOT])).toEqual([100n, -100n, null]);
    expect(nets(h)).toEqual([200n, 100n, -300n]);
  });

  it("counts nothing for a pot split between a person and a bot", () => {
    for (const rake of [0, 500]) {
      const h = hand([{ player: A, committed: 1000n, cards: [1, 14] }, { player: BOT, committed: 1000n, cards: [27, 40] }], rake);
      expect(nets(h, [BOT])).toEqual([0n, null]);
    }
  });

  it("in big blinds, and says whether another person was dealt in", () => {
    const two = hand([{ player: A, committed: 100n, cards: ACES }, { player: B, committed: 100n, cards: KINGS }]);
    expect(peopleNets(two, new Set())).toEqual([
      { netWei: 100n, netCentiBb: 1000n, withPeople: true },
      { netWei: -100n, netCentiBb: -1000n, withPeople: true },
    ]);
    expect(peopleNets(two, new Set([B]))[0]).toEqual({ netWei: 0n, netCentiBb: 0n, withPeople: false });
  });

  it("shares by net results when the cards are not known", () => {
    const h = hand([{ player: A, committed: 100n, cards: ACES }, { player: B, committed: 100n, cards: KINGS }, { player: BOT, committed: 100n, cards: THREES }]);
    const bare: HandRecord = { ...h, ...{ board: undefined, holes: undefined } };
    expect(nets(bare, [BOT])).toEqual([100n, -100n, null]);
  });

  it("is the real net without bots, and never more than zero in sum with them (random hands, with cards)", () => {
    const rng = createRng(21);
    for (let i = 0; i < 400; i++) {
      const count = rng.int(2, 6);
      const deck = Array.from({ length: 52 }, (_, c) => c).sort(() => rng.next() - 0.5);
      const level = (): bigint => BigInt(rng.int(1, 5)) * 1001n;
      const specs: Spec[] = Array.from({ length: count }, (_, s) => ({ player: addr(100 + s), committed: level(), folded: s > 1 && rng.chance(0.3), cards: [deck[2 * s]!, deck[2 * s + 1]!] }));
      // Nobody is left with chips that no one called.
      const second = specs.map((s) => s.committed).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))[1]!;
      for (const s of specs) if (s.committed > second) s.committed = second;
      if (specs.every((s) => s.folded || s.committed < second)) specs[0]!.folded = false;
      const h = hand(specs, rng.chance(0.5) ? 500 : 0, deck.slice(20, 25));
      const real = h.results.map((r) => r.collectedWei - r.committedWei);
      expect(nets(h), `hand ${i}`).toEqual(real);
      const bots = specs.filter(() => rng.chance(0.4)).map((s) => s.player);
      const sum = nets(h, bots).reduce<bigint>((n, x) => n + (x ?? 0n), 0n);
      // Each seat's amount is rounded toward zero, so a sum may be off by a wei a seat.
      expect(sum <= BigInt(count) && sum >= -h.rakeWei - BigInt(count),`hand ${i}: ${sum}`).toBe(true);
    }
  });

  it("holds the same without cards (generated hands)", () => {
    const rng = createRng(33);
    for (let i = 0; i < 400; i++) {
      const players = Array.from({ length: rng.int(2, 6) }, (_, s) => addr(200 + s));
      const h = generateHand(rng, { handId: `g${i}`, tableId: "t", endedAt: new Date(), bigBlindWei: 10n ** 18n, players });
      const real = h.results.map((r) => r.collectedWei - r.committedWei);
      nets(h).forEach((x, s) => expect((x as bigint) - real[s]! <= 10n && real[s]! - (x as bigint) <= 10n, `hand ${i} seat ${s}`).toBe(true));
      const bots = players.filter(() => rng.chance(0.4));
      const sum = nets(h, bots).reduce<bigint>((n, x) => n + (x ?? 0n), 0n);
      expect(sum <= 10n && sum >= -h.rakeWei - 10n, `hand ${i}: ${sum}`).toBe(true);
    }
  });
});
