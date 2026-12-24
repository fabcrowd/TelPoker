// Three failed or timed-out join checks within 24 hours turn a person away for the next 24. Kept in memory: a restart
// forgets it.
import type { Clock } from "./clock";

const WINDOW_MS = 24 * 3_600_000;
const LIMIT = 3;
const MAX_PEOPLE = 5_000;

export interface Strikes {
  add(userId: number): void;
  blocked(userId: number): boolean;
  /** How many people are remembered. */
  size(): number;
}

export function createStrikes(clock: Clock, maxPeople: number = MAX_PEOPLE): Strikes {
  // In the order of the last write, so that the oldest entries come first.
  const people = new Map<number, { at: number; failed: number[]; until: number }>();
  return {
    add(userId) {
      const now = clock.now();
      const before = people.get(userId);
      people.delete(userId);
      for (const [id, person] of people) {
        if (now - person.at < WINDOW_MS && people.size < maxPeople) break;
        people.delete(id);
      }
      const failed = [...(before?.failed ?? []).filter((at) => now - at < WINDOW_MS), now];
      people.set(userId, failed.length < LIMIT ? { at: now, failed, until: before?.until ?? 0 } : { at: now, failed: [], until: now + WINDOW_MS });
    },
    blocked: (userId) => clock.now() < (people.get(userId)?.until ?? 0),
    size: () => people.size,
  };
}
