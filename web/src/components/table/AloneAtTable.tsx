import Link from "next/link";
import { InviteAction } from "./InviteFriend";
import styles from "./Table.module.css";

/** For a seated player with nobody to play: why nothing happens, what will, and what they can do about it. */
export function AloneAtTable({ tableId, botTable }: { tableId: number; botTable: boolean }) {
  return (
    <div className={styles.alone} data-testid="alone-at-table">
      <p>A hand starts when a second player sits.</p>
      <div className={styles.aloneActions}>
        <InviteAction table={tableId} testId="alone-invite" announce={false} />
        {/* The lobby's filter is not in its address, so the link goes to the list. */}
        {botTable ? null : <Link href="/#tables">Tables with bots</Link>}
      </div>
    </div>
  );
}
