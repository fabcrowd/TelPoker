// Tells the group that a player sat down, from the public list of tables. Few messages: a table gets a new alert only now
// and then, and the one that is there is edited in between, which notifies nobody. What was said is kept in memory only.
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import type { ApiTable, SiteApi } from "./api";
import type { Clock } from "./clock";
import { attempt, describeError, refused } from "./errors";
import { createAlertCap, type PostRecord } from "./limits";
import { SITE_PATHS } from "./sitePaths";
import { tableAlertText } from "./texts";

/** From the end of one read to the start of the next. */
export const ALERT_POLL_GAP_MS = 20_000;
/** At most one new alert per table in this time. */
export const ALERT_TABLE_GAP_MS = 30 * 60_000;
/** Right after a live update a seat alert only edits, which notifies nobody. */
const AFTER_LIVE_MS = 5 * 60_000;
const MAX_NAME_CHARS = 32;
/** Telegram lets a bot delete its own message for this long. */
const DELETE_LIMIT_MS = 48 * 60 * 60_000;

export interface TableAlertDeps {
  api: Api;
  site: Pick<SiteApi, "tables">;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  /** False: the tables are read, but nobody who sits down is announced. */
  seats?: boolean;
  /** Gets every read as well, so that the tables are read once for all who ask. */
  also?: (tables: ApiTable[]) => Promise<void>;
  /** Gets every read first, and answers which tables hold new seat alerts back (events.ts). */
  held?: (tables: ApiTable[]) => Promise<ReadonlySet<number>>;
  /** Told of each read of the tables that failed. */
  unread?: () => Promise<void>;
  /** Told of every alert, and asked whether a live update just went out. */
  record?: PostRecord;
}

interface Kept {
  /** Real players at the last read. Undefined: not listed then, so there is nothing to compare with. */
  players?: number;
  /** `shows`: the numbers in the message, in the words an edit would use. */
  alert?: { messageId: number; shows: string; at: number };
  sentAt?: number;
}

/** An alert that is to be deleted and is still there. */
interface Doomed {
  sentAt: number;
  logged: boolean;
}

/** A name as an alert repeats it: letters, digits and spaces only, so that it can carry no link or mention. */
export function cleanName(table: ApiTable): string {
  const words = table.name.normalize("NFKC").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  return Array.from(words).slice(0, MAX_NAME_CHARS).join("").trim() || `Table ${table.number ?? table.id}`;
}

/** What the lobby would say of a table: a halted or stopped one takes no buy-in, and a full one may have bot seats to take. */
export function seating(table: ApiTable): { open: boolean; players: number; free: number; botSeats: number } {
  const taken = new Set(table.seats.map((s) => s.seat));
  const held = (table.held ?? []).filter((h) => !taken.has(h.seat)).length;
  const free = Math.max(0, table.maxSeats - table.seats.length - held);
  const { claims } = table;
  const botSeats = free > 0 || claims === undefined ? 0 : table.seats.filter((s) => s.bot && (s.seat === undefined || !claims.includes(s.seat))).length;
  return { open: table.status !== "halted" && table.status !== "stopped", players: table.seats.filter((s) => !s.bot && !s.staff).length, free, botSeats };
}

/** The message was deleted by a person, or is too old to be changed. */
const gone = (error: unknown): boolean => error instanceof GrammyError && /message to edit not found|message can't be edited|MESSAGE_ID_INVALID/.test(error.description);
const unchanged = (error: unknown): boolean => error instanceof GrammyError && error.description.includes("message is not modified");
/** A delete that no later try can do. */
export const undeletable = (error: unknown): boolean => error instanceof GrammyError && /message to delete not found|message can't be deleted|MESSAGE_ID_INVALID/.test(error.description);

/** Starts reading the tables. Returns what stops it. */
export function startTableAlerts({ api, site, groupId, webOrigin, clock, log, seats = true, also, held, unread, record }: TableAlertDeps): () => void {
  let holding: ReadonlySet<number> = new Set();
  const tables = new Map<number, Kept>();
  const cap = createAlertCap(clock);
  let stopped = false;
  let failing = false;
  let cancel = (): void => undefined;

  const doomed = new Map<number, Doomed>();
  /** A delete that fails is tried again at each read, until Telegram would refuse it anyway. */
  const discard = async (messageId: number, message: Doomed): Promise<void> => {
    try {
      await api.deleteMessage(groupId, messageId);
    } catch (error) {
      if (!message.logged) log.warn(describeError(error), "a table alert could not be deleted");
      message.logged = true;
      if (!undeletable(error) && clock.now() - message.sentAt < DELETE_LIMIT_MS) return;
    }
    doomed.delete(messageId);
  };

  const remove = async (kept: Kept): Promise<void> => {
    const { alert } = kept;
    if (alert === undefined) return;
    kept.alert = undefined;
    const message = { sentAt: alert.at, logged: false };
    doomed.set(alert.messageId, message);
    await discard(alert.messageId, message);
  };

  const mayAnnounce = (kept: Kept): boolean =>
    cap.allows() && !record?.liveWithin(AFTER_LIVE_MS) && (kept.sentAt === undefined || clock.now() - kept.sentAt >= ALERT_TABLE_GAP_MS);

  const update = async (table: ApiTable): Promise<void> => {
    const kept: Kept = tables.get(table.id) ?? {};
    tables.set(table.id, kept);
    const before = kept.players;
    const { open, players, free, botSeats } = seating(table);
    kept.players = players;
    if (!open || players === 0) return remove(kept);

    const name = cleanName(table);
    const numbers = { name, players, free, botSeats };
    const shows = tableAlertText({ ...numbers, fresh: false });
    const joinable = free + botSeats > 0;
    const options = {
      link_preview_options: { is_disabled: true },
      ...(joinable ? { reply_markup: new InlineKeyboard().url(`Join ${name}`, `${webOrigin}${SITE_PATHS.table(table.id)}`) } : {}),
    };

    if (before !== undefined && players > before && joinable && !holding.has(table.id) && mayAnnounce(kept)) {
      // A send that Telegram refused uses up neither the table's time nor the group's count. One whose outcome is unknown may
      // have arrived, so it uses up both.
      const done = await attempt(log, "a table alert could not be sent", async () => {
        const message = await api.sendMessage(groupId, tableAlertText({ ...numbers, fresh: true }), options).catch((error: unknown) => {
          if (!refused(error)) {
            kept.sentAt = clock.now();
            cap.count();
            record?.game();
          }
          throw error;
        });
        record?.game();
        await remove(kept);
        kept.sentAt = clock.now();
        kept.alert = { messageId: message.message_id, shows, at: kept.sentAt };
        cap.count();
      });
      if (done) return;
    }

    const { alert } = kept;
    if (alert === undefined || alert.shows === shows) return;
    await attempt(log, "a table alert could not be edited", async () => {
      try {
        await api.editMessageText(groupId, alert.messageId, shows, options);
      } catch (error) {
        if (gone(error)) kept.alert = undefined;
        if (!unchanged(error)) throw error;
      }
      alert.shows = shows;
    });
  };

  const poll = async (): Promise<void> => {
    try {
      for (const [messageId, message] of doomed) {
        if (stopped) return;
        await discard(messageId, message);
      }
      const listed = await site.tables().catch(async (error: unknown) => {
        if (!stopped) await unread?.();
        throw error;
      });
      failing = false;
      if (held !== undefined && !stopped) holding = await held(listed);
      for (const table of seats ? listed : []) {
        if (stopped) return;
        await update(table);
      }
      const ids = new Set(listed.map((t) => t.id));
      for (const [id, kept] of tables) {
        if (stopped || ids.has(id)) continue;
        kept.players = undefined;
        await remove(kept);
      }
      if (!stopped) await also?.(listed);
    } catch (error) {
      // Said once for each outage, not at every read.
      if (!failing) log.warn(describeError(error), "the tables could not be read for alerts");
      failing = true;
    } finally {
      if (!stopped) cancel = clock.setTimeout(poll, ALERT_POLL_GAP_MS);
    }
  };

  cancel = clock.setTimeout(poll, 0);
  return () => {
    stopped = true;
    cancel();
  };
}
