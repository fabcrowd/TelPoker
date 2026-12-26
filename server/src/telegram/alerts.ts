// Tells the group that a player sat down, from the public list of tables. Few messages: a table gets a new alert only now
// and then, and the one that is there is edited in between, which notifies nobody. What was said is kept in memory only.
import { GrammyError, InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import type { ApiTable, SiteApi } from "./api";
import type { Clock } from "./clock";
import { attempt, describeError } from "./errors";
import { createAlertCap } from "./limits";
import { SITE_PATHS } from "./sitePaths";
import { tableAlertText } from "./texts";

/** From the end of one read to the start of the next. */
export const ALERT_POLL_GAP_MS = 20_000;
/** At most one new alert per table in this time. */
export const ALERT_TABLE_GAP_MS = 30 * 60_000;
const MAX_NAME_CHARS = 32;

export interface TableAlertDeps {
  api: Api;
  site: Pick<SiteApi, "tables">;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
}

interface Kept {
  /** Real players at the last read. Undefined: not listed then, so there is nothing to compare with. */
  players?: number;
  alert?: { messageId: number; text: string };
  sentAt?: number;
}

/** A name as an alert repeats it: letters, digits and spaces only, so that it can carry no link or mention. */
function cleanName(table: ApiTable): string {
  const words = table.name.normalize("NFKC").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  return Array.from(words).slice(0, MAX_NAME_CHARS).join("").trim() || `Table ${table.id}`;
}

/** What the lobby would say of a table: a halted or stopped one takes no buy-in, and a full one may have bot seats to take. */
function seating(table: ApiTable): { open: boolean; players: number; free: number; botSeats: number } {
  const taken = new Set(table.seats.map((s) => s.seat));
  const held = (table.held ?? []).filter((h) => !taken.has(h.seat)).length;
  const free = Math.max(0, table.maxSeats - table.seats.length - held);
  const { claims } = table;
  const botSeats = free > 0 || claims === undefined ? 0 : table.seats.filter((s) => s.bot && (s.seat === undefined || !claims.includes(s.seat))).length;
  return { open: table.status !== "halted" && table.status !== "stopped", players: table.seats.filter((s) => !s.bot).length, free, botSeats };
}

/** The message was deleted by a person, or is too old to be changed. */
const gone = (error: unknown): boolean => error instanceof GrammyError && /message to edit not found|message can't be edited|MESSAGE_ID_INVALID/.test(error.description);
const unchanged = (error: unknown): boolean => error instanceof GrammyError && error.description.includes("message is not modified");

/** Starts reading the tables. Returns what stops it. */
export function startTableAlerts({ api, site, groupId, webOrigin, clock, log }: TableAlertDeps): () => void {
  const tables = new Map<number, Kept>();
  const cap = createAlertCap(clock);
  let stopped = false;
  let failing = false;
  let cancel = (): void => undefined;

  const remove = async (kept: Kept): Promise<void> => {
    const { alert } = kept;
    if (alert === undefined) return;
    kept.alert = undefined;
    await attempt(log, "a table alert could not be deleted", () => api.deleteMessage(groupId, alert.messageId));
  };

  const mayAnnounce = (kept: Kept): boolean => cap.allows() && (kept.sentAt === undefined || clock.now() - kept.sentAt >= ALERT_TABLE_GAP_MS);

  const update = async (table: ApiTable): Promise<void> => {
    const kept: Kept = tables.get(table.id) ?? {};
    tables.set(table.id, kept);
    const before = kept.players;
    const { open, players, free, botSeats } = seating(table);
    kept.players = players;
    if (!open || players === 0) return remove(kept);

    const name = cleanName(table);
    const text = tableAlertText({ name, players, free, botSeats });
    const joinable = free + botSeats > 0;
    const options = {
      link_preview_options: { is_disabled: true },
      ...(joinable ? { reply_markup: new InlineKeyboard().url(`Join ${name}`, `${webOrigin}${SITE_PATHS.table(table.id)}`) } : {}),
    };

    if (before !== undefined && players > before && joinable && mayAnnounce(kept)) {
      // A send that fails uses up neither the table's time nor the group's count.
      const done = await attempt(log, "a table alert could not be sent", async () => {
        const message = await api.sendMessage(groupId, text, options);
        await remove(kept);
        kept.alert = { messageId: message.message_id, text };
        kept.sentAt = clock.now();
        cap.count();
      });
      if (done) return;
    }

    const { alert } = kept;
    if (alert === undefined || alert.text === text) return;
    await attempt(log, "a table alert could not be edited", async () => {
      try {
        await api.editMessageText(groupId, alert.messageId, text, options);
      } catch (error) {
        if (gone(error)) kept.alert = undefined;
        if (!unchanged(error)) throw error;
      }
      alert.text = text;
    });
  };

  const poll = async (): Promise<void> => {
    try {
      const listed = await site.tables();
      failing = false;
      for (const table of listed) {
        if (stopped) return;
        await update(table);
      }
      const ids = new Set(listed.map((t) => t.id));
      for (const [id, kept] of tables) {
        if (stopped || ids.has(id)) continue;
        kept.players = undefined;
        await remove(kept);
      }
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
