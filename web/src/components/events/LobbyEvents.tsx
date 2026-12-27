"use client";

import type { EventView, LobbyTableView } from "@telcoinpoker/shared";
import Link from "next/link";
import { isAhead, nextGames, tileText } from "../../lib/events/model";
import styles from "./Events.module.css";

/** A game ahead or running, on its table's tile. The countdown is no live region: it changes each second. */
export function TileEvent({ event, nowMs }: { event: EventView | null | undefined; nowMs: number | null }) {
  if (event == null || (nowMs !== null && !isAhead(event, nowMs))) return null;
  return (
    <span className={styles.tile} data-testid="lobby-event">
      <strong>
        {event.kind === "tournament" ? "Tournament: " : ""}
        {event.name}
      </strong>
      {nowMs === null ? null : tileText(event, nowMs)}
    </span>
  );
}

/** The slim strip above the list: the next games, only when one is ahead. */
export function NextGames({ tables, nowMs }: { tables: readonly LobbyTableView[]; nowMs: number | null }) {
  if (nowMs === null) return null;
  const { shown, more } = nextGames(tables, nowMs);
  if (shown.length === 0) return null;
  return (
    <ul className={styles.games} aria-label="Next games" data-testid="next-games">
      {shown.map(({ id, table, event }) => (
        <li key={event.id} className={styles.game}>
          <span className={styles.what}>
            <strong>{event.name}</strong> · {table}
            <br />
            {tileText(event, nowMs)}
          </span>
          <Link href={`/table/${id}`} className={styles.see} aria-label={`See table, ${table}`}>
            See table
          </Link>
        </li>
      ))}
      {more > 0 ? <li className={styles.more}>and {more} more</li> : null}
    </ul>
  );
}
