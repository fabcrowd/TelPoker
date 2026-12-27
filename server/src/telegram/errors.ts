// What may be logged of an error. grammY's error objects and request URLs hold the token, and their payloads hold message
// text, so only the name and Telegram's own description are ever taken.
import { GrammyError } from "grammy";
import type { Logger } from "../bot/log";

export function describeError(error: unknown): { error: string; method?: string; description?: string } {
  if (error instanceof GrammyError) return { error: error.name, method: error.method, description: error.description };
  return { error: error instanceof Error ? error.name : "unknown" };
}

/** Telegram said no. A timeout, a network error or a server error leaves open whether the message arrived. */
export const refused = (error: unknown): boolean => error instanceof GrammyError && error.error_code < 500;

/** Runs one call that may fail (missing right, message already gone) without stopping the rest. */
export async function attempt(log: Logger, what: string, call: () => Promise<unknown>): Promise<boolean> {
  try {
    await call();
    return true;
  } catch (error) {
    log.warn(describeError(error), what);
    return false;
  }
}
