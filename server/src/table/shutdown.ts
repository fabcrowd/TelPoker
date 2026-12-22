// The server's one shutdown routine and its stdin trigger. On Windows a parent process cannot send a signal the child can
// handle, so tooling writes the line `stop` to stdin instead.
import { createInterface } from "node:readline";
import type { TableStatus } from "@telcoinpoker/shared";
import { safeReason } from "./types";

/** The running hand's grace (STOP_HAND_GRACE_MS), the transactions still under way, the rake sweep and the fee claim. */
export const STOP_TABLES_LIMIT_MS = 45_000;
/** Closing the HTTP server with its sockets, and then the database: this long each. */
export const CLOSE_LIMIT_MS = 5_000;

export interface ShutdownDeps {
  tables: { stop(): Promise<void>; loops: ReadonlyMap<number, { readonly status: TableStatus }> } | null;
  closeApp(): Promise<void>;
  closeDb(): Promise<void>;
  warn(obj: object, msg: string): void;
}

/** True when `work` ended well within `limitMs`. */
async function finished(what: string, work: Promise<void>, limitMs: number, warn: ShutdownDeps["warn"]): Promise<boolean> {
  let handle: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    handle = setTimeout(() => reject(new Error(`not done after ${limitMs} ms`)), limitMs);
  });
  try {
    await Promise.race([work, limit]);
    return true;
  } catch (error) {
    warn({ reason: safeReason(error) }, `${what} did not finish`);
    return false;
  } finally {
    clearTimeout(handle);
  }
}

/**
 * Ends within STOP_TABLES_LIMIT_MS + 2 * CLOSE_LIMIT_MS. True only when the tables stopped, none is halted and the database
 * closed. A socket whose client is gone may outlast its limit; the end of the process closes it.
 */
export async function shutDown({ tables, closeApp, closeDb, warn }: ShutdownDeps): Promise<boolean> {
  const stopped = tables === null || (await finished("stopping the tables", tables.stop(), STOP_TABLES_LIMIT_MS, warn));
  const halted = tables !== null && [...tables.loops.values()].some((loop) => loop.status === "halted");
  await finished("closing the HTTP server", closeApp(), CLOSE_LIMIT_MS, warn);
  const closed = await finished("closing the database", closeDb(), CLOSE_LIMIT_MS, warn);
  return stopped && !halted && closed;
}

/** Calls `stop` when the line `stop` arrives. */
export function onStopLine(input: NodeJS.ReadableStream, stop: () => void): void {
  createInterface({ input }).on("line", (line) => {
    if (line.trim() === "stop") stop();
  });
}
