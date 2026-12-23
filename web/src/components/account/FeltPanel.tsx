import type { ReactNode } from "react";
import styles from "./FeltPanel.module.css";

/** The head of an account page: a corner of the table, with the rail and its brass inlay curving past on the right. */
export function FeltPanel({ children }: { children: ReactNode }) {
  return (
    <div className={styles.panel}>
      <div className={styles.table} aria-hidden="true" />
      <div className={styles.content}>{children}</div>
    </div>
  );
}
