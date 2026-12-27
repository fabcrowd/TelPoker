"use client";

import { eventMoment, isEventOver, takesNewPlayers, TOURNAMENT_TABLES, type EventView, type PublicTableState } from "@telcoinpoker/shared";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../../lib/api";
import { serverNow, syncClock } from "../../lib/events/clock";
import { isNotYet, justOpened } from "../../lib/events/model";
import { usePolled } from "../../lib/lobby/usePolled";
import { useServerNow } from "./useServerNow";

const ENDED_POLL_MS = 10_000;
/** How long the page waits after the server's "not yet" before it offers the seat again. */
const NOT_YET_MS = 3_000;
interface Answer {
  after: number;
  events: EventView[];
}

const loadEvents = async (): Promise<EventView[]> => (await apiRequest<EventView[]>("/api/events")).data;

/** The newest game of the table: what the events list still holds once the table's own state has dropped it. */
const latest = (events: readonly EventView[], table: number): EventView | null =>
  events.filter((e) => e.table === table && e.kind === "tournament").sort((a, b) => b.startsAtMs - a.startsAtMs)[0] ?? null;

export interface TableEventView {
  event: EventView | null;
  nowMs: number;
  /** A tournament's table whose ended games are not read yet: nothing is claimed about what was or is planned. */
  unknown: boolean;
  /** The table is a tournament's: no top-up, no vote, no host's button, and a fixed buy-in. */
  tournament: boolean;
  /** Somebody who is not seated has no way to take a seat now. */
  noEntry: boolean;
  /** As `noEntry`, while the game is still ahead or running. */
  closed: boolean;
  over: boolean;
  /** The server said "not yet" a moment ago. */
  notYet: boolean;
  /** Whether a server notice is that "not yet", which the panel says itself. */
  quiet: (notice: string | null) => boolean;
  /** "Table 3 is open", once it has opened under the reader's eyes. */
  said: string;
}

export function useTableEvent(tableId: number, state: PublicTableState | null, notice: string | null, noticeSeq: number): TableEventView {
  // Undefined: no state yet, or a server from before the field.
  const carried = state?.event;
  const tournamentTable = carried !== undefined && TOURNAMENT_TABLES.includes(tableId);
  // An answer counts only if it was asked for after the last game the state carried: an older one knows nothing of how that ended.
  const lastGame = useRef(0);
  if (carried) lastGame.current = carried.id;
  const listed = usePolled<Answer | null>(async () => ({ after: lastGame.current, events: await loadEvents() }), { initial: null, intervalMs: ENDED_POLL_MS, enabled: tournamentTable && carried === null });
  const answer = listed.value?.after === lastGame.current ? listed.value : null;
  const unknown = tournamentTable && carried === null && answer === null;
  const event = carried ?? (tournamentTable && answer !== null ? latest(answer.events, tableId) : null);
  const nowMs = useServerNow(event !== null) ?? serverNow();

  const [holdUntil, setHoldUntil] = useState(0);
  const lagging = (text: string | null): boolean => text !== null && isNotYet(text) && carried != null && justOpened(carried, serverNow()) && takesNewPlayers(carried, serverNow());
  useEffect(() => {
    if (!lagging(notice)) return;
    setHoldUntil(serverNow() + NOT_YET_MS);
    void syncClock();
  }, [noticeSeq]); // eslint-disable-line react-hooks/exhaustive-deps
  const notYet = nowMs < holdUntil;

  // While the server says "not yet", a table that is due to open is not open.
  const over = !notYet && event !== null && isEventOver(eventMoment(event, nowMs).state);
  const tournament = tournamentTable || carried?.kind === "tournament";
  const closed = event !== null && !over && (notYet || !takesNewPlayers(event, nowMs));
  // A tournament's table takes players for its game only.
  const noEntry = closed || (tournament && (event === null || over));

  const [said, setSaid] = useState("");
  const wasClosed = useRef(false);
  useEffect(() => {
    // A "not yet" is not a closing again that would be worth saying twice.
    if (notYet) return;
    if (noEntry) setSaid("");
    else if (wasClosed.current) setSaid(`Table ${state?.number ?? tableId} is open`);
    wasClosed.current = noEntry;
  }, [noEntry, notYet, tableId, state?.number]);

  // A table that only opens has nothing left to say once it has: only a tournament has an ending.
  return { event: over && event?.kind === "open" ? null : event, nowMs, unknown, tournament, noEntry, closed, over, notYet, quiet: lagging, said };
}
