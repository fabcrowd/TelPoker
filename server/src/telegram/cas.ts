// CAS (Combot Anti-Spam, https://cas.chat), a shared list of Telegram spammers. Only the person's user id is sent. Every
// failure counts as "not listed": the join check still guards the door.
import { z } from "zod";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { describeError } from "./errors";

const URL_CHECK = "https://api.cas.chat/check?user_id=";
const TIMEOUT_MS = 3_000;
const CACHE_MS = 24 * 3_600_000;
const PER_MINUTE = 30;
const MAX_CACHED = 10_000;

// What `result` holds is not documented, so only its presence is read.
const answerSchema = z.object({ ok: z.boolean(), description: z.string().optional(), error_code: z.number().optional(), result: z.unknown().optional() });

export interface Cas {
  /** Null: no answer (an outage, a refused key, the minute's limit). Never rejects. */
  listed(userId: number): Promise<boolean | null>;
}

export interface CasDeps {
  /** Secret: it goes into one header and nowhere else. */
  key: string;
  fetch: typeof fetch;
  clock: Clock;
  log: Logger;
  /** Called once when CAS refuses the key. */
  onRefused: () => Promise<void>;
}

export function createCas({ key, fetch: fetcher, clock, log, onRefused }: CasDeps): Cas {
  const cache = new Map<number, { at: number; listed: boolean }>();
  const pending = new Map<number, Promise<boolean | null>>();
  let sent: number[] = [];
  let down = false;
  let refused = false;

  /** Null: no answer to rely on. */
  const ask = async (userId: number): Promise<boolean | null> => {
    const abort = new AbortController();
    const cancel = clock.setTimeout(() => abort.abort(), TIMEOUT_MS);
    try {
      const response = await fetcher(`${URL_CHECK}${userId}`, { headers: { Authorization: `Bearer ${key}` }, signal: abort.signal });
      const body = response.status === 401 ? null : answerSchema.parse(await response.json());
      if (body === null || body.error_code === 401) {
        if (!refused) {
          refused = true;
          await onRefused();
        }
        throw new Error("the key was refused");
      }
      if (!response.ok || body.error_code !== undefined) throw new Error("CAS answered an error");
      down = false;
      return body.ok && body.result !== undefined && body.result !== null;
    } catch (error) {
      if (!down) log.warn(describeError(error), "CAS could not be asked; nobody counts as listed until it answers");
      down = true;
      return null;
    } finally {
      cancel();
    }
  };

  return {
    listed(userId) {
      const now = clock.now();
      const kept = cache.get(userId);
      if (kept !== undefined && now - kept.at < CACHE_MS) return Promise.resolve(kept.listed);
      const running = pending.get(userId);
      if (running !== undefined) return running;
      sent = sent.filter((at) => now - at < 60_000);
      if (sent.length >= PER_MINUTE) return Promise.resolve(null);
      sent.push(now);
      const check = ask(userId)
        .then((listed) => {
          if (listed === null) return null;
          cache.delete(userId);
          for (const id of cache.keys()) {
            if (cache.size < MAX_CACHED) break;
            cache.delete(id);
          }
          cache.set(userId, { at: clock.now(), listed });
          return listed;
        })
        .finally(() => void pending.delete(userId));
      pending.set(userId, check);
      return check;
    },
  };
}
