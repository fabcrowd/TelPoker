// How often the bot answers. Telegram lets a bot send about 20 messages a minute into a group, and the bot stays well
// under that.
import type { Clock } from "./clock";
import { SHOWN_MS } from "./notices";

export const GROUP_PERSON_GAP_MS = 10_000;
export const GROUP_MESSAGES_PER_MINUTE = 20;
export const GROUP_RESERVE_PER_MINUTE = 10;
export const GROUP_ANSWERS_PER_MINUTE = GROUP_MESSAGES_PER_MINUTE - GROUP_RESERVE_PER_MINUTE;
export const PRIVATE_GAP_MS = 1_000;
export const PRIVATE_ANSWERS_PER_MINUTE = 30;
const MINUTE_MS = 60_000;
const MAX_PEOPLE = 5_000;

/** New alerts in the group, of every kind together. An edit or a deletion of one notifies nobody and is not counted. */
export const ALERTS_PER_HOUR = 3;
export const ALERTS_PER_DAY = 12;
/** Large pots have a count of their own, apart from the one above. */
export const POT_ALERTS_PER_HOUR = 3;
export const POT_ALERTS_PER_DAY = 10;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface AlertCap {
  /** Whether one more alert may go out now. */
  allows(): boolean;
  /** Counts one that went out. */
  count(): void;
}

export function createAlertCap(clock: Clock, perHour: number = ALERTS_PER_HOUR, perDay: number = ALERTS_PER_DAY): AlertCap {
  let sent: number[] = [];
  return {
    allows() {
      const now = clock.now();
      sent = sent.filter((at) => now - at < DAY_MS);
      return sent.length < perDay && sent.filter((at) => now - at < HOUR_MS).length < perHour;
    },
    count: () => void sent.push(clock.now()),
  };
}

/** Live updates of a running game (live.ts). */
export const LIVE_UPDATES_PER_DAY = 8;

/** When the bot last posted about games, shared by all that post, so that live updates keep their distance. */
export interface PostRecord {
  /** A seat alert, a big pot, an event, the day's numbers or the week's leaderboard went out, or may have. */
  game(): void;
  /** A live update went out, or may have. */
  live(): void;
  gameWithin(ms: number): boolean;
  liveWithin(ms: number): boolean;
}

export function createPostRecord(clock: Clock): PostRecord {
  let game = -Infinity;
  let live = -Infinity;
  return {
    game: () => void (game = clock.now()),
    live: () => void (live = clock.now()),
    gameWithin: (ms) => clock.now() - game < ms,
    liveWithin: (ms) => clock.now() - live < ms,
  };
}

export interface AnswerLimit {
  /** Whether this person gets an answer now; an answer let through is counted. */
  admit(chat: { id: number; type: string }, userId: number): boolean;
  /** Whether a notice of the bot's own may go into the group now; one let through counts against the group's cap. */
  admitNotice(groupId: number): boolean;
  /**
   * Posts the notice that tells a sender how to reach the bot, at most once while their last one is still on screen. It
   * counts against the group's cap. True: such a notice is there, the earlier one or this one.
   */
  askNotice(groupId: number, senderId: number, post: () => Promise<boolean>): Promise<boolean>;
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
  // In the order of the last write, as above.
  const asked = new Map<number, number>();
  return {
    admitNotice,
    async askNotice(groupId, senderId, post) {
      const now = clock.now();
      for (const [sender, at] of asked) {
        if (now - at < SHOWN_MS && asked.size <= maxPeople) break;
        asked.delete(sender);
      }
      if (asked.has(senderId)) return true;
      if (!admitNotice(groupId)) return false;
      // Held before the send, so that a second command cannot pass meanwhile.
      asked.set(senderId, now);
      const posted = await post();
      if (!posted) asked.delete(senderId);
      return posted;
    },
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
