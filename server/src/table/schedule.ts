// The table service's copy of the events (PLAN §3.18), read every five seconds from the database the dashboard writes, and
// what an event keeps out of its table. The dashboard gives the server no command.
import { eventMoment, isEventOver, takesNewPlayers, type EventView } from "@telcoinpoker/shared";
import { safeReason } from "./types";

export const EVENT_READ_MS = 5_000;

export interface EventScheduleDeps {
  read: () => Promise<EventView[]>;
  now?: () => number;
  warn?: (obj: object, msg: string) => void;
  /** Called after a read whose answer differs from the one before. */
  changed?: () => void;
}

export class EventSchedule {
  readonly #deps: EventScheduleDeps;
  #events: EventView[] = [];
  #timer: ReturnType<typeof setInterval> | null = null;
  /** Reads are numbered, so that a slow one cannot bring back what a later one has replaced. */
  #asked = 0;
  #applied = 0;

  constructor(deps: EventScheduleDeps) {
    this.#deps = deps;
  }

  /** Never rejects: a failed read keeps the last answer. */
  async refresh(): Promise<void> {
    const read = ++this.#asked;
    try {
      const events = await this.#deps.read();
      if (read < this.#applied) return;
      this.#applied = read;
      if (JSON.stringify(events) === JSON.stringify(this.#events)) return;
      this.#events = events;
      this.#deps.changed?.();
    } catch (error) {
      this.#deps.warn?.({ reason: safeReason(error) }, "reading the events failed");
    }
  }

  start(everyMs = EVENT_READ_MS): void {
    this.stop();
    this.#timer = setInterval(() => void this.refresh(), everyMs);
  }

  stop(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** The last answer, with what ended or was called off lately. */
  all(): readonly EventView[] {
    return this.#events;
  }

  /** The table's event that is ahead or running, by the server's clock; null when there is none. */
  forTable(table: number): EventView | null {
    const now = (this.#deps.now ?? Date.now)();
    return this.#events.find((e) => e.table === table && !isEventOver(eventMoment(e, now).state)) ?? null;
  }
}

const utc = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/**
 * Why the event lets nobody new into its table now; null when it does. A tournament's table takes nobody until the
 * tournament is over, also in its seating time: the server does not play tournaments yet.
 */
export function entryRefusal(event: EventView | null, nowMs: number): string | null {
  if (event === null) return null;
  if (event.kind === "tournament") {
    if (isEventOver(eventMoment(event, nowMs).state)) return null;
    return `This table is kept for a tournament set for ${utc(event.startsAtMs)}. Nobody can take a seat.`;
  }
  return takesNewPlayers(event, nowMs) ? null : `This table opens at ${utc(event.startsAtMs)}. No new players until then.`;
}
