// Time as the bot sees it, so that tests can move it.
export interface Clock {
  now(): number;
  /** Returns a function that cancels the timer. */
  setTimeout(fn: () => unknown, ms: number): () => void;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const timer = setTimeout(() => void fn(), ms);
    return () => clearTimeout(timer);
  },
};
