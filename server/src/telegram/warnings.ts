// Warnings, given by an admin or by the bot. Three within 7 days mute for 24 hours and the count starts again. Kept in
// memory: a restart forgets them.
import type { Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { attempt } from "./errors";
import { MUTED } from "./permissions";

export const WARN_LIMIT = 3;
export const WARN_MUTE_SECONDS = 24 * 3_600;
const WINDOW_MS = 7 * 24 * 3_600_000;
const MAX_PEOPLE = 5_000;

export interface Warned {
  count: number;
  /** "failed": the mute the third warning asks for could not be set. */
  mute: "none" | "done" | "failed";
}

export interface Warnings {
  warn(userId: number): Promise<Warned>;
  /** Takes the newest one back and gives the count that is left. */
  unwarn(userId: number): number;
  count(userId: number): number;
}

export function createWarnings(api: Api, groupId: number, clock: Clock, log: Logger): Warnings {
  const people = new Map<number, number[]>();
  const current = (userId: number): number[] => (people.get(userId) ?? []).filter((at) => clock.now() - at < WINDOW_MS);
  const keep = (userId: number, times: number[]): void => {
    // The oldest entries go first.
    people.delete(userId);
    if (times.length === 0) return;
    for (const id of people.keys()) {
      if (people.size < MAX_PEOPLE) break;
      people.delete(id);
    }
    people.set(userId, times);
  };

  return {
    async warn(userId) {
      const times = [...current(userId), clock.now()].slice(-WARN_LIMIT);
      keep(userId, times);
      if (times.length < WARN_LIMIT) return { count: times.length, mute: "none" };
      const until = Math.floor(clock.now() / 1000) + WARN_MUTE_SECONDS;
      const muted = await attempt(log, "a warned person could not be muted", () => api.restrictChatMember(groupId, userId, MUTED, { until_date: until }));
      if (muted) keep(userId, []);
      return { count: times.length, mute: muted ? "done" : "failed" };
    },
    unwarn(userId) {
      const times = current(userId).slice(0, -1);
      keep(userId, times);
      return times.length;
    },
    count: (userId) => current(userId).length,
  };
}
