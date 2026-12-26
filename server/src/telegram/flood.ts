// More than 10 messages in 15 s is a flood. Kept in memory; an album counts once.
import type { Clock } from "./clock";

const WINDOW_MS = 15_000;
const MAX_MESSAGES = 10;
export const MUTE_SECONDS = 600;
const MAX_PEOPLE = 5_000;

export interface Flood {
  /** "flood" on the message that goes over the limit, "muted" on those after it. */
  hit(userId: number, album: string | undefined): "ok" | "flood" | "muted";
}

export function createFlood(clock: Clock): Flood {
  const seen = new Map<number, { times: number[]; album: string | undefined; mutedUntil: number }>();
  return {
    hit(userId, album) {
      const now = clock.now();
      if (seen.size >= MAX_PEOPLE) seen.clear();
      const person = seen.get(userId) ?? { times: [], album: undefined, mutedUntil: 0 };
      if (now < person.mutedUntil) return "muted";
      if (album !== undefined && album === person.album) return "ok";
      const times = [...person.times.filter((at) => now - at < WINDOW_MS), now];
      const over = times.length > MAX_MESSAGES;
      seen.set(userId, { times: over ? [] : times, album, mutedUntil: over ? now + MUTE_SECONDS * 1000 : 0 });
      return over ? "flood" : "ok";
    },
  };
}
