import type { ReactNode } from "react";
import { LampDrawing } from "./LampDrawing";
import styles from "./StatusPage.module.css";

interface StatusPageProps {
  title: string;
  text: string;
  /** The lamp over the empty table: lit when only the address is wrong, out when something failed. */
  lamp: "lit" | "out";
  /** The ways on: buttons and links with the site's .btn class. */
  children: ReactNode;
}

/** The page a visitor meets by accident: what happened, and the ways back. Holds no state, so the error boundaries can use it. */
export function StatusPage({ title, text, lamp, children }: StatusPageProps) {
  return (
    <div className={styles.status}>
      <div className={styles.words}>
        <h1 className={styles.title}>{title}</h1>
        <p className={styles.text}>{text}</p>
        <div className={styles.actions}>{children}</div>
      </div>
      <LampDrawing lit={lamp === "lit"} className={styles.drawing} />
    </div>
  );
}
