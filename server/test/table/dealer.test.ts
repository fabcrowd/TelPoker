import { deal, deriveDeck, holeCommitment, holeSalt } from "@telcoinpoker/shared";
import { bytesToHex, keccak256, type Hex } from "viem";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { HandDealer } from "../../src/table/dealer";

const seedBytes = (n: number): Uint8Array => new Uint8Array(32).fill(n);
const playerSeeds: Hex[] = [bytesToHex(seedBytes(1)), bytesToHex(seedBytes(2)), bytesToHex(seedBytes(3))];
const SEATS = [1, 3, 4];

describe("HandDealer", () => {
  const dealer = new HandDealer(77n, () => seedBytes(9));
  dealer.receiveSeeds(SEATS, playerSeeds);
  const serverSeed = bytesToHex(seedBytes(9));

  it("commits to the seed by its keccak hash", () => {
    expect(dealer.seedHash).toBe(keccak256(serverSeed));
  });

  it("deals the deck the contract derives, with the contract's commitments and salts", () => {
    const expected = deal(deriveDeck(serverSeed, playerSeeds), 3);
    expect(dealer.holeFor(1).cards).toEqual(expected.holes[1]);
    expect(dealer.holeFor(2).salt).toBe(holeSalt(serverSeed, 77n, 4));
    expect(dealer.commitments()).toEqual(expected.holes.map((h, i) => holeCommitment(serverSeed, 77n, SEATS[i] as number, h[0], h[1])));
    expect([...dealer.board(1), ...dealer.board(2), ...dealer.board(3)]).toEqual(expected.board);
  });

  it("does not serialize or inspect to anything that holds the seed or cards", () => {
    const secret = serverSeed.slice(2);
    expect(JSON.stringify(dealer)).toBe("{}");
    expect(inspect(dealer, { showHidden: true, depth: 5 })).not.toContain(secret);
    expect(String(dealer)).not.toContain(secret);
  });

  it("shows the whole hand only after the seed was revealed", () => {
    const fresh = new HandDealer(5n, () => seedBytes(4));
    fresh.receiveSeeds(SEATS, playerSeeds);
    expect(() => fresh.revealedHand()).toThrow("not been revealed");
    expect(fresh.revealSeed()).toBe(bytesToHex(seedBytes(4)));
    expect(fresh.revealedHand().holes).toHaveLength(3);
  });

  it("refuses to deal before the seeds are in, and to take seeds twice", () => {
    const fresh = new HandDealer(6n, () => seedBytes(5));
    expect(() => fresh.holeFor(0)).toThrow("not derived");
    fresh.receiveSeeds(SEATS, playerSeeds);
    expect(() => fresh.receiveSeeds(SEATS, playerSeeds)).toThrow("already");
  });
});
