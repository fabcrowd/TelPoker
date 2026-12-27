// Tells the group now and then that a game is going on, so that people come and join it. It is fed by the one read of the
// tables (alerts.ts). One update stands at a time: a new one replaces it, and it is deleted when its game ends. Only facts of
// the public list are said, and no player is named. What was seen and sent is kept in memory, so a restart waits anew; a
// normal stop takes the standing update with it.
import { takesNewPlayers } from "@telcoinpoker/shared";
import { InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import { ALERT_POLL_GAP_MS, cleanName, seating, undeletable } from "./alerts";
import type { ApiTable } from "./api";
import type { Clock } from "./clock";
import { describeError, refused } from "./errors";
import { createAlertCap, LIVE_UPDATES_PER_DAY, type PostRecord } from "./limits";
import { liveText } from "./render";
import { SITE_PATHS } from "./sitePaths";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A game counts once two people have sat at its table this long. */
const SETTLED_MS = 15 * MINUTE_MS;
/** Fewer than two people for this long ends the game; less is a player changing seats. */
const GAME_OVER_MS = 2 * MINUTE_MS;
const UPDATE_GAP_MS = 45 * MINUTE_MS;
/** Kept away from any other post about games. */
const AFTER_POST_MS = 15 * MINUTE_MS;
/** No update this long before a scheduled game. */
const BEFORE_GAME_MS = HOUR_MS;
/** Telegram lets a bot delete its own message for this long. */
const DELETE_LIMIT_MS = 48 * HOUR_MS;
/** Longer than a few reads without the tables: what was watched has a hole in it. */
const OUTAGE_MS = 5 * ALERT_POLL_GAP_MS;
/** Unread this long, the standing update may no longer be true. */
const STALE_MS = 10 * MINUTE_MS;
/** A stop waits this long at most for the standing update to be deleted. */
const STOP_DELETE_MS = 3_000;

export interface LiveDeps {
  api: Api;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  record: PostRecord;
}

export interface LiveUpdates {
  /** Takes each read of the tables. */
  read(tables: ApiTable[]): Promise<void>;
  /** Told of each read that failed. */
  unread(): Promise<void>;
  /** Deletes the standing update; no other goes out after it. */
  stop(): Promise<void>;
}

interface Seen {
  /** Since when the table has been read without a break. */
  from: number;
  /** Since when two or more people have been at the table; undefined while there is no game. */
  since?: number;
  lastTwo: number;
  /** The hands listed at the last read. */
  hands?: Set<string>;
  /** The pots of the last hour that settled while the bot was reading. */
  pots: { at: number; pot: bigint }[];
}

export function createLiveUpdates({ api, groupId, webOrigin, clock, log, record }: LiveDeps): LiveUpdates {
  const cap = createAlertCap(clock, LIVE_UPDATES_PER_DAY, LIVE_UPDATES_PER_DAY);
  const seen = new Map<number, Seen>();
  /** Messages that are to be deleted, with the time they were sent. */
  const doomed = new Map<number, number>();
  let shown: { messageId: number; table: number; at: number } | undefined;
  let lastRead: number | undefined;
  let nextAt = 0;
  let sent = 0;
  let stopped = false;
  /** The read in hand, which a stop waits for. */
  let reading: Promise<void> = Promise.resolve();

  /** A delete that fails is tried again at each read, until Telegram would refuse it anyway. */
  const discard = async (): Promise<void> => {
    for (const [messageId, at] of doomed) {
      try {
        await api.deleteMessage(groupId, messageId);
      } catch (error) {
        log.warn(describeError(error), "a live update could not be deleted");
        if (!undeletable(error) && clock.now() - at < DELETE_LIMIT_MS) continue;
      }
      doomed.delete(messageId);
    }
  };

  const retire = (): void => {
    if (shown !== undefined) doomed.set(shown.messageId, shown.at);
    shown = undefined;
  };

  const note = (table: ApiTable, now: number): Seen => {
    const known = seen.get(table.id) ?? { from: now, lastTwo: 0, pots: [] };
    seen.set(table.id, known);
    const { open, players } = seating(table);
    if (open && players >= 2) {
      if (known.since === undefined || now - known.lastTwo >= GAME_OVER_MS) known.since = now;
      known.lastTwo = now;
    } else if (!open || now - known.lastTwo >= GAME_OVER_MS) {
      known.since = undefined;
    }
    const fresh = known.hands === undefined ? [] : (table.pots ?? []).filter((p) => !known.hands?.has(p.hand) && p.players > 0);
    known.hands = table.pots && new Set(table.pots.map((p) => p.hand));
    known.pots = [...known.pots, ...fresh.map((p) => ({ at: now, pot: p.pot }))].filter((p) => now - p.at < HOUR_MS);
    return known;
  };

  /** Open, a seat that can be taken, and no event that shuts new players out. */
  const joinable = (table: ApiTable, now: number): boolean => {
    const { open, free, botSeats } = seating(table);
    return open && free + botSeats > 0 && (!table.event || takesNewPlayers(table.event, now));
  };

  const gameAhead = (tables: ApiTable[], now: number): boolean =>
    tables.some(({ event }) => event != null && event.calledOffAtMs === null && event.startsAtMs > now && event.startsAtMs - now <= BEFORE_GAME_MS);

  const update = async (tables: ApiTable[]): Promise<void> => {
    const now = clock.now();
    // After an outage, the pots and the hour are watched as if for the first time.
    if (lastRead !== undefined && now - lastRead > OUTAGE_MS) {
      for (const known of seen.values()) Object.assign(known, { from: now, hands: undefined });
    }
    lastRead = now;
    for (const table of tables) note(table, now);
    for (const id of seen.keys()) if (!tables.some((t) => t.id === id)) seen.delete(id);

    const about = tables.find((t) => t.id === shown?.table);
    if (shown !== undefined && (about === undefined || seen.get(about.id)?.since === undefined || !joinable(about, now))) retire();
    await discard();

    if (stopped || now < nextAt || !cap.allows() || record.gameWithin(AFTER_POST_MS) || gameAhead(tables, now)) return;
    const busy = tables
      .filter((table) => {
        const since = seen.get(table.id)?.since;
        return since !== undefined && now - since >= SETTLED_MS && seating(table).players >= 2 && joinable(table, now);
      })
      .sort((a, b) => seating(b).players - seating(a).players || a.id - b.id);
    const [table, other] = busy;
    if (table === undefined) return;

    const { from, since = now, pots } = seen.get(table.id) as Seen;
    const { players, free, botSeats } = seating(table);
    const name = cleanName(table);
    const words = liveText({
      name,
      players,
      free,
      botSeats,
      hours: Math.floor((now - since) / HOUR_MS),
      hands: table.stats?.handsPerHour ?? null,
      pot: pots.reduce((most, p) => (p.pot > most ? p.pot : most), 0n),
      // Before a whole hour of reading, a larger pot may have gone by unseen.
      wholeHour: now - from >= HOUR_MS,
      turn: sent,
      second: other && { name: cleanName(other), players: seating(other).players },
    });
    let messageId: number | undefined;
    try {
      const message = await api.sendMessage(groupId, words, {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(`Join ${name}`, `${webOrigin}${SITE_PATHS.table(table.id)}`),
        // Every second one comes without a ring.
        disable_notification: sent % 2 === 1,
      });
      messageId = message.message_id;
    } catch (error) {
      log.warn(describeError(error), "a live update could not be sent");
      // Not tried again soon. One whose outcome is unknown may have arrived, so it counts.
      nextAt = now + UPDATE_GAP_MS;
      if (refused(error)) return;
    }
    nextAt = now + UPDATE_GAP_MS;
    sent++;
    cap.count();
    record.live();
    retire();
    if (messageId !== undefined) shown = { messageId, table: table.id, at: now };
    await discard();
  };

  return {
    read(tables) {
      const done = update(tables);
      reading = done.catch(() => undefined);
      return done;
    },
    async unread() {
      if (lastRead !== undefined && clock.now() - lastRead >= STALE_MS) retire();
      await discard();
    },
    async stop() {
      stopped = true;
      let cancel = (): void => undefined;
      const limit = new Promise<void>((resolve) => {
        cancel = clock.setTimeout(resolve, STOP_DELETE_MS);
      });
      const last = reading.then(() => {
        retire();
        return discard();
      });
      await Promise.race([last, limit]);
      cancel();
    },
  };
}
