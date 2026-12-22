// Writes the forge test vectors from the TypeScript reference (stable: seeded PRNG).
// Run from adiri/: npx tsx scripts/gen-vectors.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toHex, type Hex } from "viem";
import { deriveDeck } from "../src/reference/deck.js";
import { rank7 } from "../src/reference/rank7.js";

const OUT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../contracts/test/vectors");
const RANDOM_HANDS = 3000;
const PER_CATEGORY_MIN = 30;
const CONSTRUCTED_PER_CATEGORY = 40;
const DECK_CASES = 20;
const CATEGORY_NAMES = [
  "high card",
  "pair",
  "two pair",
  "trips",
  "straight",
  "flush",
  "full house",
  "quads",
  "straight flush",
];

// mulberry32
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rng = makeRng(0x7e1c01);
const int = (n: number): number => Math.floor(rng() * n);
const card = (rank: number, suit: number): number => suit * 13 + rank;

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = int(i + 1);
    [items[i], items[j]] = [items[j] as T, items[i] as T];
  }
  return items;
}

/** Pad a partial hand with random distinct cards to 7, then shuffle. */
function fill(partial: number[]): number[] {
  const used = new Set(partial);
  if (used.size !== partial.length) throw new Error("duplicate card in construction");
  const rest = shuffle(Array.from({ length: 52 }, (_, i) => i).filter((c) => !used.has(c)));
  return shuffle([...partial, ...rest.slice(0, 7 - partial.length)]);
}

const suits = (): number[] => shuffle([0, 1, 2, 3]);

function straightRanks(top: number): number[] {
  return top === 3 ? [12, 0, 1, 2, 3] : [top, top - 1, top - 2, top - 3, top - 4];
}

const constructors: Record<number, () => number[]> = {
  8: () => {
    const suit = int(4);
    return fill(straightRanks(3 + int(10)).map((r) => card(r, suit)));
  },
  7: () => {
    const rank = int(13);
    return fill([0, 1, 2, 3].map((s) => card(rank, s)));
  },
  6: () => {
    const [a = 0, b = 1, c = 2, d = 3] = suits();
    const t = int(13);
    let p = int(13);
    while (p === t) p = int(13);
    return fill([card(t, a), card(t, b), card(t, c), card(p, d), card(p, a)]);
  },
  5: () => {
    const suit = int(4);
    const ranks = shuffle(Array.from({ length: 13 }, (_, i) => i)).slice(0, 5 + int(3));
    return fill(ranks.map((r) => card(r, suit)));
  },
  4: () => fill(straightRanks(3 + int(10)).map((r) => card(r, int(4)))),
  3: () => {
    const [a = 0, b = 1, c = 2] = suits();
    const t = int(13);
    return fill([card(t, a), card(t, b), card(t, c)]);
  },
  2: () => {
    const [a = 0, b = 1] = suits();
    const x = int(13);
    let y = int(13);
    while (y === x) y = int(13);
    return fill([card(x, a), card(x, b), card(y, a), card(y, b)]);
  },
  1: () => {
    const [a = 0, b = 1] = suits();
    const x = int(13);
    return fill([card(x, a), card(x, b)]);
  },
};

const hands: number[][] = [];
for (let i = 0; i < RANDOM_HANDS; i++) hands.push(fill([]));
for (const make of Object.values(constructors)) {
  for (let i = 0; i < CONSTRUCTED_PER_CATEGORY; i++) hands.push(make());
}

const scores = hands.map((h) => rank7(h));
const perCategory = new Array<number>(9).fill(0);
for (const s of scores) perCategory[s >>> 20] = (perCategory[s >>> 20] ?? 0) + 1;
perCategory.forEach((n, cat) => {
  if (n < PER_CATEGORY_MIN) throw new Error(`category ${CATEGORY_NAMES[cat]} has only ${n} hands`);
});

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  resolve(OUT_DIR, "rank7.json"),
  JSON.stringify({ count: hands.length, cards: hands.flat(), scores }),
);

const randomBytes32 = (): Hex => toHex(BigInt(int(2 ** 30)) * 2n ** 200n + BigInt(int(2 ** 30)) * 2n ** 100n + BigInt(int(2 ** 30)), { size: 32 });
const serverSeeds: Hex[] = [];
const seatCounts: number[] = [];
const playerSeeds: Hex[] = [];
const decks: number[] = [];
for (let i = 0; i < DECK_CASES; i++) {
  const seats = 2 + (i % 8);
  const server = randomBytes32();
  const players = Array.from({ length: seats }, randomBytes32);
  serverSeeds.push(server);
  seatCounts.push(seats);
  playerSeeds.push(...players);
  decks.push(...deriveDeck(server, players));
}
writeFileSync(
  resolve(OUT_DIR, "deck.json"),
  JSON.stringify({ count: DECK_CASES, serverSeeds, seatCounts, playerSeeds, decks }),
);

process.stdout.write(
  `rank7 vectors: ${hands.length}\n` +
    perCategory.map((n, c) => `  ${CATEGORY_NAMES[c]}: ${n}`).join("\n") +
    `\ndeck vectors: ${DECK_CASES}\n`,
);
