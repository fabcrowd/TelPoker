"use client";

import { useEffect, useState } from "react";
import { Fold } from "../Fold";
import styles from "./Table.module.css";

const COPIED_MS = 3_000;

/** Hands over the link to this table. The link carries the table's number and nothing else: no query, no name, no address. */
export function InviteAction({ table, testId = "invite", announce = true }: { table: number; testId?: string; /** False inside a status region, which says "Link copied" itself. */ announce?: boolean }) {
  // Counts the copies, so that a second press shows the words for the full time again; 0 shows none.
  const [copied, setCopied] = useState(0);
  const [byHand, setByHand] = useState<string | null>(null);

  useEffect(() => {
    if (copied === 0) return;
    const timer = setTimeout(() => setCopied(0), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  async function invite(): Promise<void> {
    const url = `${window.location.origin}/table/${table}`;
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "TelcoinPoker", text: `Join me at table ${table} on TelcoinPoker.`, url });
        return;
      } catch (error) {
        // The person closed the share sheet, or pressed again while it is open. Any other failure falls through to copying.
        const name = (error as { name?: unknown } | null)?.name;
        if (name === "AbortError" || name === "InvalidStateError") return;
      }
    }
    try {
      // Without a clipboard this throws too, and ends in the same field.
      await navigator.clipboard.writeText(url);
      setByHand(null);
      setCopied((n) => n + 1);
    } catch {
      setCopied(0);
      setByHand(url);
    }
  }

  return (
    <>
      <button type="button" className="tp-btn small" onClick={() => void invite()} data-testid={testId === "invite" ? "invite-friend" : testId}>
        Invite a friend
      </button>
      {copied > 0 ? (
        <span className="t-small c-2" role={announce ? "status" : undefined} data-testid={`${testId}-status`}>
          Link copied.
        </span>
      ) : null}
      {byHand !== null ? (
        <label className={`t-small c-2 ${styles.inviteByHand}`}>
          Copy this link:
          <input className="tp-input" readOnly value={byHand} aria-label="Link to this table" onFocus={(e) => e.currentTarget.select()} data-testid={`${testId}-link`} />
        </label>
      ) : null}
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
