import { BotTag } from "./BotTag";
import { CountryFlag } from "./CountryFlag";
import styles from "./PlayerName.module.css";

export function PlayerName({ username, country, bot }: { username: string; country: string; bot?: boolean }) {
  return (
    <span className={styles.name}>
      <CountryFlag code={country} />
      <span data-username>{username}</span>
      {bot ? <BotTag /> : null}
    </span>
  );
}
