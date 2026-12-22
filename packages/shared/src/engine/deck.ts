// Deck derivation and hole commitments, shared by the engine, the server and the Adiri reference tests.
import { encodePacked, keccak256, type Hex } from "viem";

/** seed = keccak256(abi.encodePacked(serverSeed, playerSeeds)); then Fisher-Yates from 51 down to 1. */
export function deriveDeck(serverSeed: Hex, playerSeeds: readonly Hex[]): number[] {
  const seed = keccak256(
    encodePacked(["bytes32", ...playerSeeds.map(() => "bytes32" as const)], [serverSeed, ...playerSeeds]),
  );
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i >= 1; i--) {
    const h = keccak256(encodePacked(["bytes32", "uint8"], [seed, i]));
    const j = Number(BigInt(h) % BigInt(i + 1));
    const tmp = deck[i] as number;
    deck[i] = deck[j] as number;
    deck[j] = tmp;
  }
  return deck;
}

export interface Deal {
  holes: [number, number][];
  board: number[];
}

/** Seat s holds deck[2s], deck[2s+1]; the board is deck[2n .. 2n+4]. */
export function deal(deck: readonly number[], seats: number): Deal {
  const holes: [number, number][] = [];
  for (let s = 0; s < seats; s++) holes.push([deck[2 * s] as number, deck[2 * s + 1] as number]);
  return { holes, board: deck.slice(2 * seats, 2 * seats + 5) };
}

export function holeSalt(serverSeed: Hex, handId: bigint, seat: number): Hex {
  return keccak256(encodePacked(["bytes32", "uint64", "uint8"], [serverSeed, handId, seat]));
}

/** keccak256(abi.encodePacked(handId, seat, card1, card2, salt)). */
export function holeCommitment(
  serverSeed: Hex,
  handId: bigint,
  seat: number,
  card1: number,
  card2: number,
): Hex {
  const salt = holeSalt(serverSeed, handId, seat);
  return keccak256(
    encodePacked(["uint64", "uint8", "uint8", "uint8", "bytes32"], [handId, seat, card1, card2, salt]),
  );
}
