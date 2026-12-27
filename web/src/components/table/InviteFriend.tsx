"use client";

import { useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Fold } from "../Fold";
import { InvitePanel, InviteSeats } from "./InvitePanel";
import panelStyles from "./InvitePanel.module.css";
import styles from "./Table.module.css";

/** The one invite action, in its two parts, for a place where the button moves and the open panel must stay. */
export function useInvite(table: number, testId = "invite", className = "tp-btn small"): { button: ReactNode; panel: ReactNode } {
  // Where the open panel is drawn, outside the drawer or the bar that holds the button; null while it is closed.
  const [host, setHost] = useState<Element | null>(null);
  const { myTurn } = useContext(InviteSeats);

  // The panel never holds up play.
  useEffect(() => {
    if (myTurn) setHost(null);
  }, [myTurn]);

  const button = (
    <button
      type="button"
      className={`${className} ${panelStyles.open}${myTurn ? " is-off" : ""}`}
      aria-haspopup="dialog"
      // Not `disabled`: focus can still come back to it.
      aria-disabled={myTurn || undefined}
      onClick={(e) => {
        if (myTurn) return;
        // A tap does not focus a button everywhere, and the panel gives focus back to what had it.
        e.currentTarget.focus();
        setHost(e.currentTarget.closest(".tp") ?? document.body);
      }}
      data-testid={testId === "invite" ? "invite-friend" : testId}
    >
      Invite
    </button>
  );
  const panel = host === null ? null : createPortal(<InvitePanel table={table} testId={testId} onClose={() => setHost(null)} />, host);
  return { button, panel };
}

/** A button that opens the panel with the link to this table. */
export function InviteAction({ table, testId, className }: { table: number; testId?: string; className?: string }) {
  const { button, panel } = useInvite(table, testId, className);
  return (
    <>
      {button}
      {panel}
    </>
  );
}

export function InviteFriend({ table }: { table: number }) {
  return (
    <section className={`tp-panel ${styles.invite}`} aria-label="Play with a friend">
      <Fold summary={<h2 className="t-h3">Play with a friend</h2>}>
        <p className="t-small c-2">Send the link to this table. A friend can watch at once and sit down after the get-started steps.</p>
      </Fold>
      <InviteAction table={table} />
    </section>
  );
}
