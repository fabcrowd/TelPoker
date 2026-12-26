"use client";

import { useState } from "react";
import { STREET_NAMES, tagLabel, type ActionTracker, type LogEntry } from "../../lib/table/actionLog";
import { exactLabel, amountText, type AmountContext } from "../../lib/table/amounts";
import { compactRows } from "../../lib/table/compactRows";
import { cardLabel } from "./CardFace";
import { BotTag } from "../BotTag";
import styles from "./Table.module.css";

/** An action's words in the units the player chose; in big blinds the exact TEL text is the title. */
function ActionText({ tag, amounts }: { tag: Extract<LogEntry, { type: "action" }>["tag"]; amounts?: AmountContext }) {
  if (amounts?.units !== "bb") return <>{tag.text}</>;
  return <span title={tagLabel(tag, exactLabel)}>{tagLabel(tag, (wei) => amountText(wei, amounts).text)}</span>;
}

export { Entries as LogEntries };

function Entries({ entries, amounts }: { entries: LogEntry[]; amounts?: AmountContext }) {
  return (
    <ol className={styles.logList}>
      {entries.map((e, i) =>
        e.type === "street" ? (
          <li key={i} className={styles.logStreet}>
            {STREET_NAMES[e.street] ?? `Street ${e.street}`}
            {e.board.length > 0 ? <span className="c-3"> {e.board.map(cardLabel).join(" ")}</span> : null}
          </li>
        ) : (
          <li key={i} data-kind={e.tag.kind}>
            <b>{e.username}</b>{e.bot ? <BotTag /> : null} <ActionText tag={e.tag} amounts={amounts} />
          </li>
        ),
      )}
    </ol>
  );
}

/** Who did what in this hand, in order, with the street headings and the board as it landed. The last hand's log stays below it. */
export function ActionLog({ tracker, defaultOpen, amounts }: { tracker: ActionTracker; defaultOpen: boolean; amounts?: AmountContext }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <aside className={`tp-panel-raised ${styles.logPanel}`} data-testid="action-log" aria-label="Hand log">
      <button type="button" className="tp-btn quiet small" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="action-log-toggle">
        {open ? "Hide log" : "Hand log"}
      </button>
      {open ? (
        <div className={styles.logBody}>
          {tracker.entries.length > 0 ? <Entries entries={tracker.entries} amounts={amounts} /> : <p className="t-small c-3">No hand in progress.</p>}
          {tracker.previous ? (
            <details data-testid="action-log-previous">
              <summary className="t-small c-3">Previous hand {tracker.previous.handId}</summary>
              <Entries entries={tracker.previous.entries} amounts={amounts} />
            </details>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}

/** The reference's "This hand" panel at the stage's bottom-right: the last three confirmed actions, a divider where the street changes, and a button for the full log. */
export function CompactLog({ tracker, amounts }: { tracker: ActionTracker; amounts?: AmountContext }) {
  const [full, setFull] = useState(false);
  const entries = tracker.entries.length > 0 ? tracker.entries : (tracker.previous?.entries ?? []);
  const rows = compactRows(entries);
  const newest = rows.findLastIndex((e) => e.type === "action");
  return (
    <aside className={`tp-panel-raised ${styles.compactLog} ${full ? styles.compactFull : ""}`} aria-label="This hand" data-testid="compact-log">
      <div className={styles.compactHead}>
        <span className={styles.bandTitle}>This hand</span>
        <button type="button" className="tp-btn quiet small" aria-expanded={full} onClick={() => setFull(!full)} data-testid="compact-log-toggle">
          {full ? "Less" : "Full log"}
        </button>
      </div>
      {full ? (
        <div className={styles.logBody}>
          <Entries entries={entries} amounts={amounts} />
        </div>
      ) : rows.length > 0 ? (
        <ol className={`${styles.logList} ${styles.compactLines}`} data-testid="compact-log-lines">
          {rows.map((e, i) =>
            e.type === "street" ? (
              <li key={i} className={styles.compactStreet}>
                {STREET_NAMES[e.street] ?? `Street ${e.street}`}
              </li>
            ) : (
              <li key={i} data-kind={e.tag.kind} data-newest={i === newest ? "true" : undefined}>
                <b>{e.username}</b>{e.bot ? <BotTag /> : null} <ActionText tag={e.tag} amounts={amounts} />
              </li>
            ),
          )}
        </ol>
      ) : (
        <p className="t-small c-3">No actions yet.</p>
      )}
    </aside>
  );
}
