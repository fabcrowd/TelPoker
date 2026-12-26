// A group post at set times. Nothing is kept across a restart: the next time comes from the clock and only ever moves
// forward, so a start after it waits for the following one and nothing is posted twice.
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import type { Clock } from "./clock";
import { describeError } from "./errors";

export const RETRY_GAP_MS = 10 * 60_000;
export const MAX_RETRIES = 6;

export interface ScheduledPost {
  api: Api;
  groupId: number;
  clock: Clock;
  log: Logger;
  /** The post's name in the log. */
  what: string;
  /** The first time later than `now`. */
  nextAt: (now: number) => number;
  /** The message as plain text with its one button, or null for no post this time. It throws when the site cannot be read. */
  compose: () => Promise<{ text: string; button: string; url: string } | null>;
}

/** Telegram said no. A timeout, a network error or a server error leaves open whether the message arrived. */
const refused = (error: unknown): boolean => error instanceof GrammyError && error.error_code < 500;

/** Starts waiting for the next time. Returns what stops it. */
export function startScheduledPost({ api, groupId, clock, log, what, nextAt, compose }: ScheduledPost): () => void {
  let stopped = false;
  let cancel = (): void => undefined;

  /** True: the read or the send surely failed, so it may be tried again. */
  const post = async (): Promise<boolean> => {
    let message;
    try {
      message = await compose();
    } catch (error) {
      log.warn(describeError(error), `${what} could not be read`);
      return true;
    }
    if (stopped || message === null) return false;
    try {
      await api.sendMessage(groupId, message.text, {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(message.button, message.url),
      });
    } catch (error) {
      log.warn(describeError(error), `${what} could not be sent`);
      return refused(error);
    }
    return false;
  };

  const wait = (due: number, at: number, tries: number): void => {
    cancel = clock.setTimeout(async () => {
      const again = await post();
      if (stopped) return;
      if (again && tries < MAX_RETRIES) return wait(due, clock.now() + RETRY_GAP_MS, tries + 1);
      // Later than the time just handled, also when the timer fired a moment early.
      const next = nextAt(Math.max(clock.now(), due));
      wait(next, next, 0);
    }, at - clock.now());
  };

  const first = nextAt(clock.now());
  wait(first, first, 0);
  return () => {
    stopped = true;
    cancel();
  };
}
