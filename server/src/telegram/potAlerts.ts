// Tells the group of a large pot, from the pots the public list of tables carries. No player is named. It is fed by the one
// read of the tables (alerts.ts). What was seen is kept in memory only.
import { InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import { cleanName, seating } from "./alerts";
import type { ApiTable } from "./api";
import type { Clock } from "./clock";
import { describeError, refused } from "./errors";
import { createAlertCap, POT_ALERTS_PER_DAY, POT_ALERTS_PER_HOUR } from "./limits";
import { potAlertText } from "./render";
import { SITE_PATHS } from "./sitePaths";

/** A pot counts from this many big blinds, when at least one person was dealt into the hand. */
const BIG_POT_BB = 100n;

export interface PotAlertDeps {
  api: Api;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
}

/** Returns what takes each read of the tables. */
export function createPotAlerts({ api, groupId, webOrigin, clock, log }: PotAlertDeps): (tables: ApiTable[]) => Promise<void> {
  const cap = createAlertCap(clock, POT_ALERTS_PER_HOUR, POT_ALERTS_PER_DAY);
  // The hands each table listed at the last read, and no older ones: after a restart of the server, whose hand numbers may
  // repeat or be lower, nothing from before holds a new hand back. A table with no entry is only noted.
  let seen = new Map<number, Set<string>>();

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
    // A pot the cap holds back is dropped: it is in `seen` now.
    if (best === undefined || !cap.allows()) return;
    const { table, pot } = best;
    const name = cleanName(table);
    const { open, free, botSeats } = seating(table);
    const label = `${open && free + botSeats > 0 ? "Join" : "Watch"} ${name}`;
    // A send that fails is not tried again. It counts unless Telegram refused it: it may have arrived.
    try {
      await api.sendMessage(groupId, potAlertText(name, pot, table.bigBlind), {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(label, `${webOrigin}${SITE_PATHS.table(table.id)}`),
      });
    } catch (error) {
      log.warn(describeError(error), "a pot alert could not be sent");
      if (refused(error)) return;
    }
    cap.count();
  };
}
