import Link from "next/link";
import type { ReactNode } from "react";
import type { ActionTracker } from "../../lib/table/actionLog";
import type { AmountContext } from "../../lib/table/amounts";
import { LogEntries } from "./ActionLog";
import styles from "./Table.module.css";

const WATCH_LINES = 3;

/** A signed-out visitor's last three lines of the hand log, on an upright phone. It keeps its height while empty, so the felt does not move as lines arrive. */
export function WatchLog({ tracker, amounts }: { tracker: ActionTracker; amounts?: AmountContext }) {
  const entries = tracker.entries.length > 0 ? tracker.entries : (tracker.previous?.entries ?? []);
  return (
    // Not live: the page's event region already announces each action.
    <div className={styles.watchLog} data-testid="watch-log">
      <LogEntries entries={entries.slice(-WATCH_LINES)} amounts={amounts} />
    </div>
  );
}

/** What a signed-out visitor at a table is told: they are watching, how to take a seat, and where the other tables are. */
export function WatchStep({ botsWait, className, button, children }: { botsWait: boolean; className: string; button: ReactNode; children?: ReactNode }) {
  return (
    <span className={className}>
      <span>{botsWait ? "You are watching. Sign in; bots join when you sit." : "You are watching. Sign in to take a seat."}</span>
      {button}
      <Link href="/#tables" className="tp-btn" data-testid="other-tables">
        Other tables
      </Link>
      {children}
    </span>
  );
}
