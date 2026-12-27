"use client";

import { DEFAULT_LEVEL_MINUTES, DEFAULT_MIN_PLAYERS, eventMoment, type PublicTableState } from "@telcoinpoker/shared";
import type { ReactNode } from "react";
import { blindLevel, clockText, fullTimeText, ordinal, playersLeft, untilText } from "../../lib/events/model";
import { amountLabel, unitText } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { Fold } from "../Fold";
import styles from "./Events.module.css";
import type { TableEventView } from "./useTableEvent";

const CHIPS_BACK = "Every buy-in is back in the lobby balance.";
const DID_NOT_START = "It did not start in time.";

/**
 * The panel stands over the room for somebody without a seat who cannot take one yet, and when a tournament has ended;
 * everyone else reads the strip. A game that is running is there to be watched.
 */
export const showsPanel = (view: TableEventView, seated: boolean): boolean =>
  view.event !== null && !seated && ((view.closed && eventMoment(view.event, view.nowMs).state !== "running") || (view.over && view.tournament));

function playedLines(view: TableEventView, rules: PublicTableState["rules"]): string[] {
  const blinds = `${unitText(rules.smallBlind)} / ${unitText(rules.bigBlind)} ${unitName()}`;
  if (view.event?.kind !== "tournament") return [`No-limit hold'em, blinds ${blinds}`, `Buy-in ${unitText(rules.minBuyIn)} to ${unitText(rules.maxBuyIn)} ${unitName()}`];
  return [
    `Everyone starts with ${amountLabel(rules.minBuyIn)}.`,
    `Blinds start at ${blinds} and double every ${view.event.levelMinutes ?? DEFAULT_LEVEL_MINUTES} minutes.`,
    "No new chips after the first hand.",
    "Last one standing keeps the chips on the table.",
    "Who leaves takes the chips they still have and is out.",
  ];
}

/** Over or called off: how it ended. */
function Ending({ view, listClass }: { view: TableEventView; listClass: string }) {
  const event = view.event!;
  if (eventMoment(event, view.nowMs).state === "called_off") {
    return (
      <>
        <p>
          <strong>Called off.</strong> {event.callOffReason ?? DID_NOT_START}
        </p>
        <p>{CHIPS_BACK}</p>
      </>
    );
  }
  return (
    <>
      <p>
        <strong>{event.winner ? `${event.winner} won` : "The game is over"}</strong>
      </p>
      <ol className={listClass}>
        {[...event.results].sort((a, b) => a.place - b.place).map((r) => (
          <li key={`${r.place}:${r.username}`}>
            {r.place}. {r.username || "A player without a name"}
          </li>
        ))}
      </ol>
    </>
  );
}

/** `compact`: on a phone the card stands in the flow above the room, so that it covers nothing, and what is played is folded. */
export function EventPanel({ view, rules, signIn, compact = false }: { view: TableEventView; rules: PublicTableState["rules"]; signIn: ReactNode; compact?: boolean }) {
  const event = view.event!;
  const waiting = view.notYet || view.nowMs >= event.startsAtMs;
  const played = (
    <ul className={styles.lines}>
      {playedLines(view, rules).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
  return (
    <section className={compact ? styles.flow : `tp-panel-raised ${styles.panel}`} aria-label={event.name} data-testid="event-panel">
      <h2 className={styles.name}>{event.name}</h2>
      {view.over ? (
        <Ending view={view} listClass={styles.places!} />
      ) : (
        <>
          {/* Not a live region: a screen reader must not be told every second. */}
          <p className={styles.count} data-testid="event-countdown">
            {waiting ? "Opening now..." : `${event.kind === "tournament" ? "Starts" : "Opens"} ${untilText(event.startsAtMs, view.nowMs)}`}
          </p>
          <p className={styles.small}>{fullTimeText(event.startsAtMs)}</p>
          {signIn}
          {compact ? <Fold summary="What is played">{played}</Fold> : played}
        </>
      )}
    </section>
  );
}

function running(view: TableEventView, state: PublicTableState, username: string | null): ReactNode {
  const event = view.event!;
  const clock = blindLevel(event, state.rules, view.nowMs);
  const mine = username === null ? undefined : event.results.find((r) => r.username === username);
  const left = playersLeft(state.seats);
  return (
    <>
      {mine ? <strong>You finished {ordinal(mine.place)}</strong> : null}
      {clock ? (
        <>
          <span>
            Level {clock.level}, blinds {unitText(state.rules.smallBlind)} / {unitText(state.rules.bigBlind)}
          </span>
          <span>{clock.next ? `Next ${unitText(clock.next.small)} / ${unitText(clock.next.big)} in ${clockText(clock.inMs)}` : "Blinds are at their highest"}</span>
        </>
      ) : null}
      <span>
        {left} {left === 1 ? "player" : "players"} left
      </span>
    </>
  );
}

export function EventStrip({ view, state, username }: { view: TableEventView; state: PublicTableState; username: string | null }) {
  const event = view.event!;
  const moment = eventMoment(event, view.nowMs).state;
  const seats = `${state.seats.length} of ${state.rules.maxSeats} seated, ${event.minPlayers ?? DEFAULT_MIN_PLAYERS} needed`;
  return (
    <div className={styles.strip} data-testid="event-strip">
      {view.over ? (
        <Ending view={view} listClass={styles.places!} />
      ) : moment === "running" ? (
        running(view, state, username)
      ) : (
        <>
          <strong>{event.name}</strong>
          <span>
            {moment === "seating"
              ? view.nowMs < event.startsAtMs
                ? `Seats are open. Starts ${untilText(event.startsAtMs, view.nowMs)}. ${seats}`
                : `Seats are open. Waiting for players. ${seats}`
              : `${event.kind === "tournament" ? "Starts" : "Opens"} ${untilText(event.startsAtMs, view.nowMs)}`}
          </span>
        </>
      )}
    </div>
  );
}
