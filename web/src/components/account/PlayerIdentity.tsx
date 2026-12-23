import { countryName, type PublicPlayer } from "@telcoinpoker/shared";
import type { ReactNode } from "react";
import { formatDate } from "../../lib/format";
import { PlayerName } from "../PlayerName";
import { FeltPanel } from "./FeltPanel";
import styles from "./PlayerIdentity.module.css";

export interface PlayerIdentityProps {
  player: PublicPlayer;
  headingTestId: string;
  children?: ReactNode;
}

/** Who the page is about: the name at full size, then the country and the date the player joined. */
export function PlayerIdentity({ player, headingTestId, children }: PlayerIdentityProps) {
  return (
    <FeltPanel>
      <h1 className={styles.heading} data-testid={headingTestId}>
        <PlayerName username={player.username} country={player.country} bot={player.bot} />
      </h1>
      <p className={styles.facts}>
        {countryName(player.country)} · Member since {formatDate(player.memberSince)}
      </p>
      {children}
    </FeltPanel>
  );
}
