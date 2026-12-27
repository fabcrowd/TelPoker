import Link from "next/link";
import styles from "./Landing.module.css";
import { TableScene } from "./TableScene";

/** The lobby's column that starts with the get-started steps and goes on with the table list. */
const START_HREF = "#tables";

/**
 * What stands above the lobby, for a visitor and for a signed-in player. Its headline is the page's h1, so the lobby below takes
 * titleLevel 2. `seatHref`: where "Take a seat" leads, a table where the lobby knows one for this player.
 */
export function Landing({ seatHref = START_HREF }: { seatHref?: string }) {
  return (
    <div className={styles.landing} data-testid="landing">
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.art}>
          <TableScene />
        </div>
        <div className={styles.pitch}>
          <h1 id="landing-title" className={styles.headline}>
            Poker where every bet is on a public chain
          </h1>
          <p className={styles.support}>
            Free no-limit hold&apos;em, played with test chips.
          </p>
          <div className={styles.actions}>
            {seatHref.startsWith("#") ? (
              <a href={seatHref} className="btn">
                Take a seat
              </a>
            ) : (
              <Link href={seatHref} className="btn">
                Take a seat
              </Link>
            )}
            <Link href="/practice" className="btn btn-secondary">
              Try a practice hand
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
