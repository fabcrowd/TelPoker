// Test fixtures only: events in every state, around one start time.
import type { EventView } from "@telcoinpoker/shared";

export const START = Date.UTC(2027, 0, 9, 20, 0, 0);
export const MINUTE = 60_000;

export function openEvent(over: Partial<EventView> = {}): EventView {
  return {
    id: 1, table: 3, kind: "open", name: "Saturday game", startsAtMs: START, closesAtMs: START - 60 * MINUTE, createdAtMs: START - 3 * 24 * 60 * MINUTE,
    startedAtMs: null, finishedAtMs: null, calledOffAtMs: null, callOffReason: null, levelMinutes: null, minPlayers: null, winner: null, results: [], ...over,
  };
}

export const tournament = (over: Partial<EventView> = {}): EventView =>
  openEvent({ id: 2, table: 9, kind: "tournament", name: "Friday freezeout", levelMinutes: 8, minPlayers: 3, ...over });
