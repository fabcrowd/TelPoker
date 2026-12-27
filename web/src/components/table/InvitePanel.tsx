"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import styles from "./InvitePanel.module.css";
import table from "./Table.module.css";
import { useDialogFocus } from "./useDialogFocus";

const COPIED_MS = 3_000;

/** What the table page knows and an invite button needs: the seats a friend could take (null: not known), whether it is the viewer's turn and whether the table is halted. */
export const InviteSeats = createContext<{ free: number | null; myTurn: boolean; halted?: boolean }>({ free: null, myTurn: false });

function seatsLine(free: number): string {
  if (free <= 0) return "The table is full; your friend can watch until a seat is free.";
  return free === 1 ? "1 seat is free now." : `${free} seats are free now.`;
}

/** The link to this table, to copy or to share. The link carries the table's number and nothing else: no query, no name, no address. */
export function InvitePanel({ table: tableId, testId, onClose }: { table: number; testId: string; onClose: () => void }) {
  const { free, halted = false } = useContext(InviteSeats);
  // Counts the copies, so that a second press shows the words for the full time again; 0 shows none.
  const [copied, setCopied] = useState(0);
  const [byHand, setByHand] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  useDialogFocus(sheetRef, onClose);
  // Declared after the line above, so it runs after the focus has gone back to the opener. With the opener gone the focus would be left
  // on the page: it goes to the action area, or else to the table.
  useEffect(
    () => () => {
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      const place = document.querySelector<HTMLElement>('[data-testid="action-band"]') ?? document.querySelector<HTMLElement>('[data-testid="table-main"]');
      place?.focus({ preventScroll: true });
    },
    [],
  );
  const url = `${window.location.origin}/table/${tableId}`;
  const title = `Invite a friend to Table ${tableId}`;

  useEffect(() => {
    if (copied === 0) return;
    const timer = setTimeout(() => setCopied(0), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy(): Promise<void> {
    try {
      // Without a clipboard this throws too, and ends in the same field.
      await navigator.clipboard.writeText(url);
      setByHand(false);
      setCopied((n) => n + 1);
    } catch {
      setCopied(0);
      setByHand(true);
      fieldRef.current?.focus();
      fieldRef.current?.select();
    }
  }

  async function share(): Promise<void> {
    try {
      await navigator.share({ title: "TelcoinPoker", text: `Join me at table ${tableId} on TelcoinPoker.`, url });
    } catch (error) {
      // The person closed the share sheet, or pressed again while it is open. Any other failure falls through to copying.
      const name = (error as { name?: unknown } | null)?.name;
      if (name === "AbortError" || name === "InvalidStateError") return;
      await copy();
    }
  }

  return (
    // The panel is drawn outside the drawer or the bar, but React still hands them its events: they stop here.
    <div
      className={`${table.backdrop} ${styles.scrim}`}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
      data-testid={`${testId}-backdrop`}
    >
      <div ref={sheetRef} className={`tp-panel-raised ${table.sheet} ${styles.panel}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} data-testid={`${testId}-panel`}>
        <h2 className="t-h3">{title}</h2>
        <input ref={fieldRef} className={`tp-input ${styles.link}`} readOnly value={url} aria-label="Link to this table" onFocus={(e) => e.currentTarget.select()} data-testid={`${testId}-link`} />
        <div className={styles.actions}>
          <button type="button" className="tp-btn primary" onClick={() => void copy()} data-testid={`${testId}-copy`}>
            {copied > 0 ? "Copied" : "Copy link"}
          </button>
          {typeof navigator.share === "function" ? (
            <button type="button" className="tp-btn" onClick={() => void share()} data-testid={`${testId}-share`}>
              Share
            </button>
          ) : null}
        </div>
        {/* The button says "Copied" to the eye; this says it to a screen reader. */}
        <p className={byHand ? "t-small c-2" : "sr-only"} role="status" data-testid={`${testId}-status`}>
          {byHand ? "Press and hold to copy" : copied > 0 ? "Link copied." : ""}
        </p>
        {free === null ? null : (
          <p className="t-small c-2" data-testid={`${testId}-seats`}>
            {halted ? "This table is halted right now." : seatsLine(free)}
          </p>
        )}
      </div>
    </div>
  );
}
