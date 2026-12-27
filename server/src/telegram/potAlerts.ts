// Tells the group of a large pot, from the pots the public list of tables carries. No player is named. It is fed by the one
// read of the tables (alerts.ts). What was seen is kept in memory only.
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import { cleanName, seating } from "./alerts";
import type { ApiTable } from "./api";
import type { Clock } from "./clock";
import { describeError, refused } from "./errors";
import { createAlertCap, POT_ALERTS_PER_DAY, POT_ALERTS_PER_HOUR, type PostRecord } from "./limits";
import { potAlertText } from "./render";
import { SITE_PATHS } from "./sitePaths";

/** A pot counts from this many big blinds, when at least one person was dealt into the hand. */
const BIG_POT_BB = 100n;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** At least this long between two pot posts. */
const POT_ALERT_GAP_MS = 10 * MINUTE_MS;
/** And this long before a pot that beats all of the last 24 hours. */
const POT_RECORD_GAP_MS = 3 * MINUTE_MS;
/** A pot held back by the time since the last post waits this long at most. */
const POT_WAIT_MS = 10 * MINUTE_MS;

export interface PotAlertDeps {
  api: Api;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  record?: PostRecord;
}

/** Returns what takes each read of the tables. */
export function createPotAlerts({ api, groupId, webOrigin, clock, log, record }: PotAlertDeps): (tables: ApiTable[]) => Promise<void> {
  const cap = createAlertCap(clock, POT_ALERTS_PER_HOUR, POT_ALERTS_PER_DAY);
  // The hands each table listed at the last read, and no older ones: after a restart of the server, whose hand numbers may
  // repeat or be lower, nothing from before holds a new hand back. A table with no entry is only noted.
  let seen = new Map<number, Set<string>>();
  /** The pots posted in the last 24 hours, oldest first. */
  let posted: { at: number; pot: bigint; bigBlind: bigint }[] = [];
  /** The largest pot that is held back by the time since the last post. */
  let waiting: { table: ApiTable; pot: bigint; since: number } | undefined;
  /** Telegram asked for no send before this. */
  let holdUntil = 0;

  return async (tables) => {
    const before = seen;
    seen = new Map();
    let best: { table: ApiTable; pot: bigint } | undefined;
    for (const table of tables) {
      if (table.pots === undefined) continue;
      seen.set(table.id, new Set(table.pots.map((p) => p.hand)));
      const known = before.get(table.id);
      if (known === undefined || table.bigBlind <= 0n) continue;
      for (const { hand, pot, players } of table.pots) {
        if (known.has(hand) || players < 1 || pot < BIG_POT_BB * table.bigBlind) continue;
        // The larger in big blinds, compared without a division.
        if (best === undefined || pot * best.table.bigBlind > best.pot * table.bigBlind) best = { table, pot };
      }
    }
    const now = clock.now();
    posted = posted.filter((p) => now - p.at < DAY_MS);
    if (waiting !== undefined && now - waiting.since > POT_WAIT_MS) waiting = undefined;
    if (best !== undefined && (waiting === undefined || best.pot * waiting.table.bigBlind > waiting.pot * best.table.bigBlind)) waiting = { ...best, since: now };
    if (waiting === undefined) return;
    const { pot } = waiting;
    const { bigBlind, id } = waiting.table;
    // Larger in big blinds than every pot posted in the last 24 hours: it goes out also when the numbers are used up.
    const largest = posted.every((p) => pot * p.bigBlind > p.pot * bigBlind);
    // A pot the cap holds back is dropped: it is in `seen` now.
    if (!largest && !cap.allows()) {
      waiting = undefined;
      return;
    }
    const last = posted.at(-1);
    if (now < holdUntil || (last !== undefined && now - last.at < (largest ? POT_RECORD_GAP_MS : POT_ALERT_GAP_MS))) return;
    // The seats as they are now; the big blind stays the one the pot was measured by.
    const table = tables.find((t) => t.id === id) ?? waiting.table;
    const held = waiting;
    waiting = undefined;
    const name = cleanName(table);
    const { open, free, botSeats } = seating(table);
    const label = `${open && free + botSeats > 0 ? "Join" : "Watch"} ${name}`;
    // A send that fails is not tried again, unless Telegram only asked to wait. It counts unless Telegram refused it: it may have arrived.
    try {
      await api.sendMessage(groupId, potAlertText(name, pot, bigBlind), {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(label, `${webOrigin}${SITE_PATHS.table(table.id)}`),
      });
    } catch (error) {
      log.warn(describeError(error), "a pot alert could not be sent");
      if (error instanceof GrammyError && error.error_code === 429) {
        waiting = held;
        holdUntil = clock.now() + (error.parameters.retry_after ?? 0) * 1_000;
      }
      if (refused(error)) return;
    }
    cap.count();
    posted.push({ at: now, pot, bigBlind });
    record?.game();
  };
}
