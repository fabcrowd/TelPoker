import { MIN_HANDS_FOR_WINRATE, type MyProfile } from "@telcoinpoker/shared";
import Link from "next/link";
import styles from "./Leaderboard.module.css";
import { unitName } from "../../lib/unit";

/** `profile` is the signed-in player's own, or null for a visitor. */
export function SidePanels({ profile }: { profile: MyProfile | null }) {
  return (
    <aside className={styles.side} aria-label="About this leaderboard">
      <section className={styles.note}>
        <h2>How it is computed</h2>
        <p>Winnings are the {unitName()} a player collected minus the {unitName()} they put in, after rake, over the period. A table&apos;s flat fee per hand is not counted.</p>
        <p>BB/100 is the big blinds won per 100 hands. Each hand counts in its own big blind, so different stakes compare fairly.</p>
        <p>{`BB/100 needs at least ${MIN_HANDS_FOR_WINRATE} hands in the period. Below that it shows a dash and is not ranked.`}</p>
        <p>A hand counts only once it has settled. In the 7 and 30 day rankings, older hands drop out as time passes.</p>
      </section>
      <section className={styles.note}>
        <h2>Privacy</h2>
        <p>Players can hide themselves from leaderboards in their account settings. The ranks below them close up, and their profile page stays visible.</p>
        {profile && !profile.showOnLeaderboards ? <p className={styles.hiddenNow}>You are hidden now, so you have no rank here.</p> : null}
        {profile ? (
          <Link href="/account" className="btn btn-secondary">
            Open settings
          </Link>
        ) : null}
      </section>
    </aside>
  );
}
