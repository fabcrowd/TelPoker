// The posts of a scheduled table or tournament (PLAN §3.18), out of what `GET /api/events` answers. It is fed by the one
// read of the tables (alerts.ts). A post goes out at its moment or up to three minutes late, never later. What was posted is kept in memory only.
import { eventMoment, SEATING_MS, START_GRACE_MS, type EventView } from "@telcoinpoker/shared";
import { InlineKeyboard, type Api } from "grammy";
import type { Logger } from "../bot/log";
import { cleanName } from "./alerts";
import type { ApiTable, SiteApi } from "./api";
import type { Clock } from "./clock";
import { describeError, refused } from "./errors";
import type { PostRecord } from "./limits";
import * as text from "./render";
import { SITE_PATHS } from "./sitePaths";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A post this much behind its moment still goes out. */
const LATE_MS = 3 * MINUTE_MS;
/** Of two posts of a countdown closer than this, only the later one goes out. */
const APART_MS = 5 * MINUTE_MS;
/** Longer than a change takes to reach the bot: the two caches of 5 and 15 s and the 20 s between reads. */
const SEEN_MS = MINUTE_MS;
/** Seat alerts for the table are held back from this long before the start until this long after it. */
const HELD_BEFORE_MS = HOUR_MS;
const HELD_AFTER_MS = 10 * MINUTE_MS;
/** An event that is no longer listed is forgotten this long after its start. */
const FORGET_AFTER_MS = 30 * MINUTE_MS;

export interface EventPostDeps {
  api: Api;
  site: Pick<SiteApi, "events">;
  groupId: number;
  webOrigin: string;
  clock: Clock;
  log: Logger;
  record?: PostRecord;
}

interface Kept {
  view: EventView;
  /** Since when the start time is known: the planning, or the read that showed a move. The countdown counts from here. */
  anchor: number;
  /** The start moved after a post had gone out. */
  moved: boolean;
  /** A post about this event has gone out, in this process or, by the clock, before a restart. */
  told: boolean;
  done: Set<string>;
}

interface Slot {
  key: "new" | "hour" | "ten" | "start";
  at: number;
}

/** The posts before and at the start, without those that a later one follows too closely. */
function countdown({ view, anchor, moved }: Kept): Slot[] {
  const start = view.startsAtMs;
  const slots: Slot[] = [];
  if (moved || anchor > start - HOUR_MS) slots.push({ key: "new", at: anchor });
  if (anchor <= start - HOUR_MS) slots.push({ key: "hour", at: start - HOUR_MS });
  if (anchor <= start - SEATING_MS) slots.push({ key: "ten", at: start - SEATING_MS });
  slots.push({ key: "start", at: start });
  return slots.filter((slot, i) => !slots.slice(i + 1).some((later) => later.at - slot.at < APART_MS));
}

/** When it was called off. A tournament that did not start in its grace time is, also before the server has written it. */
function calledOffAt(view: EventView, now: number): number | null {
  if (view.calledOffAtMs !== null) return view.calledOffAtMs;
  // A moment longer than the grace, so that a start at the last second is read first.
  const off = view.kind === "tournament" && eventMoment(view, now - SEEN_MS / 2).state === "called_off";
  return off ? view.startsAtMs + START_GRACE_MS : null;
}

/** What takes each read of the tables, posts what is due and answers which tables hold their seat alerts back. */
export function createEventPosts({ api, site, groupId, webOrigin, clock, log, record }: EventPostDeps): (tables: ApiTable[]) => Promise<ReadonlySet<number>> {
  const kept = new Map<number, Kept>();
  let failing = false;

  const note = (view: EventView): void => {
    const now = clock.now();
    const known = kept.get(view.id);
    if (known === undefined) {
      const entry: Kept = { view, anchor: view.createdAtMs, moved: false, told: false, done: new Set() };
      const off = view.calledOffAtMs;
      entry.told = countdown(entry).some((slot) => slot.at < now - LATE_MS && (off === null || slot.at + SEEN_MS <= off));
      kept.set(view.id, entry);
      return;
    }
    if (view.startsAtMs !== known.view.startsAtMs) {
      known.anchor = now;
      known.moved = known.told;
      known.done.clear();
    }
    known.view = view;
  };

  const post = async (entry: Kept, key: string, at: number, table: ApiTable | undefined, message: () => { words: string; join?: boolean }): Promise<void> => {
    const late = clock.now() - at;
    if (late < 0 || late > LATE_MS || entry.done.has(key)) return;
    const id = entry.view.table;
    const { words, join } = message();
    const label = `${join ? "Join" : "See"} ${table ? cleanName(table) : `Table ${id}`}`;
    try {
      await api.sendMessage(groupId, words, {
        link_preview_options: { is_disabled: true },
        reply_markup: new InlineKeyboard().url(label, `${webOrigin}${SITE_PATHS.table(id)}`),
      });
    } catch (error) {
      log.warn(describeError(error), "an event could not be posted");
      // A refused post is tried again at the next read. One whose outcome is unknown may have arrived.
      if (refused(error)) return;
    }
    entry.done.add(key);
    entry.told = true;
    record?.game();
  };

  const due = async (entry: Kept, table: ApiTable | undefined): Promise<void> => {
    const { view } = entry;
    const name = table ? cleanName(table) : `Table ${view.table}`;
    const tournament = view.kind === "tournament";
    const off = calledOffAt(view, clock.now());
    if (off !== null) {
      if (entry.told) await post(entry, "off", off, table, () => ({ words: text.eventOffText(name, view) }));
      return;
    }
    if (tournament && view.finishedAtMs !== null) {
      await post(entry, "end", view.finishedAtMs, table, () => ({ words: text.tournamentOverText(name, view) }));
      return;
    }
    for (const { key, at } of countdown(entry)) {
      if (key === "start") {
        if (!tournament) await post(entry, key, at, table, () => ({ words: text.tableOpenText(name, view), join: true }));
        // Only when it really started: the players at the table and those already out.
        else if (view.startedAtMs !== null) await post(entry, key, view.startedAtMs, table, () => ({ words: text.tournamentStartedText(name, view, table ? table.seats.length + view.results.length : 0) }));
        continue;
      }
      await post(entry, key, at, table, () => {
        const minutes = Math.max(1, Math.round((view.startsAtMs - clock.now()) / MINUTE_MS));
        if (key === "new" && entry.moved) return { words: text.eventMovedText(name, view) };
        if (tournament && (key === "ten" || minutes * MINUTE_MS <= SEATING_MS)) return { words: text.seatsOpenText(name, minutes, table), join: true };
        if (key === "ten") return { words: text.tableSoonText(name, minutes) };
        return { words: text.eventAheadText(name, view, minutes, table) };
      });
    }
  };

  return async (tables) => {
    try {
      const listed = await site.events();
      failing = false;
      for (const view of listed) note(view);
      const ids = new Set(listed.map((view) => view.id));
      for (const [id, entry] of kept) {
        const start = entry.view.startsAtMs;
        // An opening leaves the list at its time, so the bot keeps it. One that is gone well before its time was removed.
        const forget = !ids.has(id) && (clock.now() < start - LATE_MS || clock.now() > start + FORGET_AFTER_MS);
        if (forget) kept.delete(id);
        else await due(entry, tables.find((t) => t.id === entry.view.table));
      }
    } catch (error) {
      // Nothing is posted without a read: the event may have been called off. Said once for each outage.
      if (!failing) log.warn(describeError(error), "the events could not be read");
      failing = true;
    }
    const now = clock.now();
    const held = [...kept.values()].filter(({ view }) => calledOffAt(view, now) === null && now >= view.startsAtMs - HELD_BEFORE_MS && now < view.startsAtMs + HELD_AFTER_MS);
    return new Set(held.map(({ view }) => view.table));
  };
}
