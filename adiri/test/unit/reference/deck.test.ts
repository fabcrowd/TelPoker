import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { keccak256, encodePacked, toHex, type Hex } from "viem";
import { deal, deriveDeck, holeCommitment, holeSalt } from "../../../src/reference/deck.js";

const bytes32 = fc.bigInt({ min: 0n, max: 2n ** 256n - 1n }).map((n): Hex => toHex(n, { size: 32 }));
const seeds = fc.array(bytes32, { minLength: 2, maxLength: 9 });

describe("reference deck", () => {
  it("is a permutation of 0..51", () => {
    fc.assert(
      fc.property(bytes32, seeds, (server, players) => {
        const sorted = [...deriveDeck(server, players)].sort((a, b) => a - b);
        return sorted.every((c, i) => c === i) && sorted.length === 52;
      }),
      { numRuns: 100 },
    );
  });

  it("a different server seed gives a different deck in practice", () => {
    fc.assert(
      fc.property(bytes32, bytes32, seeds, (a, b, players) => {
        fc.pre(a !== b);
        return deriveDeck(a, players).join() !== deriveDeck(b, players).join();
      }),
      { numRuns: 100 },
    );
  });

  it("a different player seed gives a different deck in practice", () => {
    fc.assert(
      fc.property(bytes32, seeds, bytes32, (server, players, other) => {
        fc.pre(other !== players[0]);
        const changed = [other, ...players.slice(1)];
        return deriveDeck(server, players).join() !== deriveDeck(server, changed).join();
      }),
      { numRuns: 100 },
    );
  });

  it("is deterministic", () => {
    const s = keccak256("0x01");
    const p = [keccak256("0x02"), keccak256("0x03")];
    expect(deriveDeck(s, p)).toEqual(deriveDeck(s, p));
  });

  it("deals two cards per seat then five board cards", () => {
    const deck = deriveDeck(keccak256("0x01"), [keccak256("0x02"), keccak256("0x03"), keccak256("0x04")]);
    const d = deal(deck, 3);
    expect(d.holes).toEqual([
      [deck[0], deck[1]],
      [deck[2], deck[3]],
      [deck[4], deck[5]],
    ]);
    expect(d.board).toEqual(deck.slice(6, 11));
  });

  it("hole commitment follows the stated encoding", () => {
    const server = keccak256("0x0a");
    const salt = keccak256(encodePacked(["bytes32", "uint64", "uint8"], [server, 7n, 2]));
    expect(holeSalt(server, 7n, 2)).toBe(salt);
    expect(holeCommitment(server, 7n, 2, 5, 40)).toBe(
      keccak256(encodePacked(["uint64", "uint8", "uint8", "uint8", "bytes32"], [7n, 2, 5, 40, salt])),
    );
  });
});
