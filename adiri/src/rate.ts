/** Public RPC etiquette: never more than this many requests per second from this harness. */
export const RATE_LIMIT_PER_SECOND = 10;

const MIN_GAP_MS = Math.ceil(1000 / RATE_LIMIT_PER_SECOND);

export type Limiter = () => Promise<void>;

/** Serialises request starts at least MIN_GAP_MS apart. */
export function createLimiter(gapMs: number = MIN_GAP_MS, now: () => number = Date.now): Limiter {
  let nextFree = 0;
  return async () => {
    const t = now();
    const start = Math.max(t, nextFree);
    nextFree = start + gapMs;
    const wait = start - t;
    if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
  };
}
