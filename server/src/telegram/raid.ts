// Raid mode: after a wave of people asking to join (one who asks again counts once), new requests are declined at once, without a question, for 30 minutes. Kept in
// memory: a restart ends it.
import type { AdminLog } from "./adminlog";
import type { Clock } from "./clock";

const WINDOW_MS = 60_000;
const MAX_PEOPLE = 15;
export const RAID_MS = 30 * 60_000;

export interface Raid {
  /** Counts a person's join request. True: it is to be declined. */
  request(userId: number): Promise<boolean>;
  on(): void;
  off(): void;
}

export function createRaid(clock: Clock, adminLog: AdminLog): Raid {
  /** Who asked within the window, and when last. Never more than one over the limit: that one starts raid mode. */
  const recent = new Map<number, number>();
  /** Cancels the end of the running raid mode. Null: it is off. */
  let cancel: (() => void) | null = null;

  const off = (): void => {
    cancel?.();
    cancel = null;
    recent.clear();
  };
  const on = (): void => {
    off();
    cancel = clock.setTimeout(async () => {
      off();
      await adminLog.say("Raid mode is over: people who ask to join get the question again.");
    }, RAID_MS);
  };

  return {
    on,
    off,
    async request(userId) {
      if (cancel !== null) return true;
      const now = clock.now();
      for (const [id, at] of recent) if (now - at >= WINDOW_MS) recent.delete(id);
      recent.set(userId, now);
      if (recent.size <= MAX_PEOPLE) return false;
      on();
      await adminLog.say(`Raid mode is on for 30 minutes: more than ${MAX_PEOPLE} people asked to join in 60 seconds. New requests are declined without a question. /raid off ends it.`);
      return true;
    },
  };
}
