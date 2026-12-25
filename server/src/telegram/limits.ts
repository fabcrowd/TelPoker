// How often the bot answers. Telegram lets a bot send about 20 messages a minute into a group, and the bot stays well
// under that.
import type { Clock } from "./clock";

export const GROUP_PERSON_GAP_MS = 10_000;
export const GROUP_MESSAGES_PER_MINUTE = 20;
export const GROUP_RESERVE_PER_MINUTE = 10;
export const GROUP_ANSWERS_PER_MINUTE = GROUP_MESSAGES_PER_MINUTE - GROUP_RESERVE_PER_MINUTE;
export const PRIVATE_GAP_MS = 2_000;
export const PRIVATE_ANSWERS_PER_MINUTE = 20;
const MINUTE_MS = 60_000;
const MAX_PEOPLE = 5_000;

export interface AnswerLimit {
  /** Whether this person gets an answer now; an answer let through is counted. */
  admit(chat: { id: number; type: string }, userId: number): boolean;
  /** Whether a notice of the bot's own may go into the group now; one let through counts against the group's cap. */
  admitNotice(groupId: number): boolean;
}

export function createAnswerLimit(clock: Clock, maxPeople: number = MAX_PEOPLE): AnswerLimit {
  // In the order of the last write, so that the oldest entries go first.
  const people = new Map<string, number[]>();
  // Kept apart: however many people write, a group's count is never dropped.
  const groups = new Map<number, number[]>();
  const recent = (times: number[] | undefined, now: number): number[] => (times ?? []).filter((at) => now - at < MINUTE_MS);
  const admitNotice = (groupId: number): boolean => {
    const now = clock.now();
    const all = recent(groups.get(groupId), now);
    if (all.length >= GROUP_ANSWERS_PER_MINUTE) return false;
    groups.set(groupId, [...all, now]);
    return true;
  };
  return {
    admitNotice,
    admit(chat, userId) {
      const now = clock.now();
      const isPrivate = chat.type === "private";
      const person = `${chat.id}:${userId}`;
      const own = recent(people.get(person), now);
      const last = own.at(-1);
      if (last !== undefined && now - last < (isPrivate ? PRIVATE_GAP_MS : GROUP_PERSON_GAP_MS)) return false;
      if (isPrivate ? own.length >= PRIVATE_ANSWERS_PER_MINUTE : !admitNotice(chat.id)) return false;
      people.delete(person);
      people.set(person, [...own, now]);
      for (const key of people.keys()) {
        if (people.size <= maxPeople) break;
        people.delete(key);
      }
      return true;
    },
  };
}
