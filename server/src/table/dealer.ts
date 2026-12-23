// The dealer of one hand. The server seed and the undealt cards live here and nowhere else: they leave this module
// only through revealSeed (for `settle`), holeFor (to one seat; the hand tables it for everyone once an all-in hand has its
// whole board on the chain) and board (as each street is posted). The class
// keeps them in private fields and refuses to serialize, so a log line or a JSON response cannot carry them.
import { randomBytes } from "node:crypto";
import { deal, deriveDeck, holeCommitment, holeSalt } from "@telcoinpoker/shared";
import { bytesToHex, keccak256, type Hex } from "viem";

export type RandomSource = (bytes: number) => Uint8Array;

const SEED_BYTES = 32;
const FLOP_CARDS = 3;
const SINGLE_CARD = 1;

export interface HoleDeal {
  cards: [number, number];
  salt: Hex;
}

export interface RevealedHand {
  holes: [number, number][];
  board: number[];
}

export class HandDealer {
  readonly seedHash: Hex;
  readonly #handId: bigint;
  readonly #serverSeed: Hex;
  #seatNumbers: readonly number[] | null = null;
  #dealt: { holes: [number, number][]; board: number[] } | null = null;
  #seedRevealed = false;

  constructor(handId: bigint, random: RandomSource = randomBytes) {
    this.#handId = handId;
    this.#serverSeed = bytesToHex(random(SEED_BYTES));
    this.seedHash = keccak256(this.#serverSeed);
  }

  /** Derives the deck once every snapshot seat's seed is in. `seatNumbers` and `playerSeeds` are in snapshot order. */
  receiveSeeds(seatNumbers: readonly number[], playerSeeds: readonly Hex[]): void {
    if (this.#dealt !== null) throw new Error("seeds were already received");
    if (seatNumbers.length !== playerSeeds.length || seatNumbers.length < 2) throw new Error("one seed per seat is needed");
    this.#seatNumbers = seatNumbers;
    this.#dealt = deal(deriveDeck(this.#serverSeed, playerSeeds), seatNumbers.length);
  }

  #require(): { holes: [number, number][]; board: number[]; seats: readonly number[] } {
    if (this.#dealt === null || this.#seatNumbers === null) throw new Error("the deck is not derived yet");
    return { ...this.#dealt, seats: this.#seatNumbers };
  }

  /** Hole cards and salt for one snapshot position. The caller sends them to that seat's owner only. */
  holeFor(position: number): HoleDeal {
    const { holes, seats } = this.#require();
    const cards = holes[position];
    const seat = seats[position];
    if (cards === undefined || seat === undefined) throw new Error(`no snapshot position ${position}`);
    return { cards: [cards[0], cards[1]], salt: holeSalt(this.#serverSeed, this.#handId, seat) };
  }

  /** The hole commitments posted with street 0, in snapshot order. */
  commitments(): Hex[] {
    const { holes, seats } = this.#require();
    return holes.map((cards, i) => holeCommitment(this.#serverSeed, this.#handId, seats[i] as number, cards[0], cards[1]));
  }

  /** Board cards for a street: 1 the flop, 2 the turn, 3 the river. */
  board(street: number): number[] {
    const { board } = this.#require();
    if (street === 1) return board.slice(0, FLOP_CARDS);
    if (street === 2 || street === 3) return board.slice(FLOP_CARDS + street - 2, FLOP_CARDS + street - 2 + SINGLE_CARD);
    throw new Error(`no board cards for street ${street}`);
  }

  /** The seed for `settle`. After this call the deck may be shown. */
  revealSeed(): Hex {
    this.#seedRevealed = true;
    return this.#serverSeed;
  }

  /** Every hole card and the full board, only after the seed went out with `settle`. */
  revealedHand(): RevealedHand {
    if (!this.#seedRevealed) throw new Error("the seed has not been revealed");
    const { holes, board } = this.#require();
    return { holes, board };
  }

  toJSON(): Record<string, never> {
    return {};
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "HandDealer";
  }
}
