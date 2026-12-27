"use client";

import type { VoteView } from "@telcoinpoker/shared";
import { useLocalNow } from "../../lib/table/useLocalNow";
import { LATE_TEXT, mineOf, motionText, secondsLeft } from "./Votes";
import styles from "./Votes.module.css";

function Running({ vote, me, onCast }: { vote: VoteView; me: string | null; onCast: (id: string, yes: boolean) => void }) {
  const seconds = secondsLeft(vote, useLocalNow(0, true));
  const mine = mineOf(vote, me);
  // A vote to add a bot names its starter to everyone, the starter too.
  const mineToSay = vote.startedBy === me && vote.motion.kind !== "addBot";
  return (
    <>
      <p className={styles.barText}>
        <strong>{mineToSay ? "You" : vote.startedBy}</strong> {mineToSay ? "want" : "wants"} to {motionText(vote)}.
        <span className="c-3" data-testid="vote-count">
          {" "}
          {vote.yes.length} of {vote.needed} needed{mine === "yes" || mine === "no" ? `, you voted ${mine}` : ""}
        </span>
        {me !== null && vote.late?.includes(me) ? <span className="c-3"> {LATE_TEXT}</span> : null}
      </p>
      {/* Hidden from screen readers: the live region would speak every second. */}
      <time className={styles.clock} aria-hidden="true">
        {seconds} s
      </time>
      {mine === "open" ? (
        <span className={styles.barButtons}>
          <button type="button" className="tp-btn small primary" onClick={() => onCast(vote.id, true)} data-testid="vote-yes">
            Yes
          </button>
          <button type="button" className="tp-btn small" onClick={() => onCast(vote.id, false)} data-testid="vote-no">
            No
          </button>
        </span>
      ) : null}
    </>
  );
}

/**
 * The vote that is running, or for a few seconds how one ended or what the host did: a row of its own, so it never covers a card
 * or a control. The live region stays in the page, so that what appears in it is spoken.
 */
export function VoteNotice({ open, note, me, onCast }: { open: VoteView | null; note: string | null; me: string | null; onCast: (id: string, yes: boolean) => void }) {
  return (
    <div className={styles.live} role="status" aria-live="polite">
      {open !== null || note !== null ? (
        <div className={styles.bar} data-testid="vote-bar">
          {open !== null ? <Running key={open.id} vote={open} me={me} onCast={onCast} /> : <p className={styles.barText}>{note}</p>}
        </div>
      ) : null}
    </div>
  );
}
