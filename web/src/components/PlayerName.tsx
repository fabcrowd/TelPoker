import { CountryFlag } from "./CountryFlag";
import styles from "./PlayerName.module.css";

export function PlayerName({ username, country }: { username: string; country: string }) {
  return (
    <span className={styles.name}>
      <CountryFlag code={country} />
      <span data-username>{username}</span>
    </span>
  );
}
