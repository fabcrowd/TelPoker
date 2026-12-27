"use client";

import { useEffect } from "react";
import { isTyping } from "../../lib/table/typing";
import styles from "./Practice.module.css";

/** The finished hand from which on the page offers a real table. */
const INVITE_FROM_HAND = 3;

/** The phone's menu or the drawer is open, or the key was pressed inside one of them. */
const elsewhere = (target: EventTarget | null): boolean =>
  document.querySelector('#table-drawer[data-open="true"], [aria-controls="practice-menu"][aria-expanded="true"]') !== null ||
  (target instanceof Element && target.closest("#table-drawer, #practice-menu") !== null);

/** Enter or N deals the next hand, except while a field is typed in, the menu or the drawer has the player, or Enter presses a button or a link. */
function useNextHandKeys(onNext: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target) || elsewhere(event.target)) return;
      const key = event.key.toLowerCase();
      if (key !== "n" && key !== "enter") return;
      if (key === "enter" && event.target instanceof Element && event.target.closest("button, a, summary") !== null) return;
      event.preventDefault();
      onNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNext]);
}

interface AfterHandProps {
  handNo: number;
  /** Why the hand went as it did; null when there is nothing true and short to say. */
  why: string | null;
  onNext: () => void;
  /** Kept by the page: this part is new after every hand. */
  dismissed: boolean;
  onDismiss: () => void;
}

/** Under the result: the way on, and from the third hand one line that offers a table with other players. */
export function AfterHand({ handNo, why, onNext, dismissed, onDismiss }: AfterHandProps) {
  useNextHandKeys(onNext);
  return (
    <div className={styles.afterHand}>
      {why ? (
        <p className={styles.why} data-testid="why-won">
          {why}
        </p>
      ) : null}
      <button type="button" className={`tp-btn primary ${styles.next}`} onClick={onNext} aria-keyshortcuts="Enter N" data-testid="next-hand">
        Next hand
        <span className="tp-key" aria-hidden="true">
          N
        </span>
      </button>
      {handNo >= INVITE_FROM_HAND && !dismissed ? (
        <p className={styles.invite} data-testid="invite">
          <span>Ready for a table with other players?</span> <a href="/#tables">Take a seat</a>
          <button type="button" className="tp-btn quiet small" onClick={onDismiss}>
            Dismiss
          </button>
        </p>
      ) : null}
    </div>
  );
}
