import { MIN_HANDS_FOR_WINRATE, type MyProfile } from "@telcoinpoker/shared";
import Link from "next/link";
import { Fold } from "../Fold";
import styles from "./Leaderboard.module.css";
import { unitName } from "../../lib/unit";
import { formatDate } from "../../lib/format";

/** Why a BB/100 is missing from a row. The BB/100 ranking shows it above the list; elsewhere it is folded here. */
export const MINIMUM_LINE = `BB/100 needs at least ${MIN_HANDS_FOR_WINRATE} hands with another player in the period. With fewer, a player has no BB/100 and is not ranked by it.`;

/** `profile` is the signed-in player's own, or null for a visitor. */
export function SidePanels({ profile, explainMinimum, since }: { profile: MyProfile | null; explainMinimum: boolean; since?: string }) {
  return (
    <aside className={styles.side} aria-label="About this leaderboard">
      {profile && !profile.showOnLeaderboards ? <p className={styles.hiddenNow}>You are hidden now, so you have no rank here.</p> : null}
      <Fold summary="How it is computed">
        <p>Winnings are the {unitName()} a player took from others minus what others took from them, after rake, over the period. A table&apos;s flat fee per hand is not counted.</p>
        <p>Winnings count only chips won from and lost to other players. Chips won from or lost to bots do not count.</p>
        <p>BB/100 is the big blinds won per 100 hands with another player. Each hand counts in its own big blind, so different stakes compare fairly.</p>
        {explainMinimum ? <p>{MINIMUM_LINE}</p> : null}
        <p>A hand counts only once it has settled. In the 7 and 30 day rankings, older hands drop out as time passes.</p>
        {since ? <p>The leaderboard started over on {formatDate(since)}.</p> : null}
      </Fold>
      <Fold summary="Privacy">
        <p>Players can hide themselves from leaderboards in their account settings. The ranks below them close up, and their profile page stays visible.</p>
      </Fold>
      {profile ? (
        <Link href="/account" className="btn btn-secondary">
          Open settings
        </Link>
      ) : null}
    </aside>
  );
}
