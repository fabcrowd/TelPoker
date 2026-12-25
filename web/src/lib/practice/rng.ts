// Seeded randomness (mulberry32). Good enough for a table with nothing at stake, and it makes a session repeatable.

export type Rng = () => number;

const WORD = 2 ** 32;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** An independent stream per list of numbers, so no random state has to be carried from step to step. */
function words(parts: readonly number[]): () => number {
  const seed = parts.reduce((hash, part) => mulberry32((hash ^ part) >>> 0)(), 0);
  return mulberry32(seed);
}

export function rngFor(...parts: number[]): Rng {
  const next = words(parts);
  return () => next() / WORD;
}

/** 32 bytes, as the engine's `deriveDeck` takes its seed. */
export function bytes32For(...parts: number[]): `0x${string}` {
  const next = words(parts);
  return `0x${Array.from({ length: 8 }, () => next().toString(16).padStart(8, "0")).join("")}`;
}
