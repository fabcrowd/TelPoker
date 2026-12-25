import styles from "../components/brand/BrandLockup.module.css";

/**
 * A spade whose top is cut off as a lid, the way the top face of a block is drawn. The cut also reads as a player in shades.
 * MARK_SHADE is the body, MARK_LIGHT the lid and the stem. The same drawing as public/favicon.svg and the logo files.
 */
export const MARK_SHADE = "M12.26 20.94C9.71 23.81 8 27.18 8 31.5C8 39 12 47 19.5 47C23.9 47 29.4 43.5 32 37.5C34.6 43.5 40.1 47 44.5 47C52 47 56 39 56 31.5C56 27.18 54.29 23.81 51.74 20.94L32 32Z";
export const MARK_LIGHT = "M32 4C28.28 9.89 19.96 13.66 14.16 19.01L32 29L49.84 19.01C44.04 13.66 35.72 9.89 32 4ZM30.7 45.6L33.3 45.6L44 60L20 60Z";

const MARK_PX = 28;
const STACKED_MARK_PX = 56;

/** Decorative: the name stands next to it, or on the link around it. It is brass next to that name: the body in one tone, the lid and the stem lighter. */
export function BrandMark({ size = MARK_PX }: { size?: number }) {
  return (
    <svg viewBox="4 4 56 56" width={size} height={size} aria-hidden="true" focusable="false">
      <path fill="var(--brass-500)" d={MARK_SHADE} />
      <path fill="var(--brass-300)" d={MARK_LIGHT} />
    </svg>
  );
}

/** The mark with the wordmark, which is real text and reads "TelcoinPoker". */
export function BrandLockup({ form = "horizontal", size }: { form?: "horizontal" | "stacked"; size?: number }) {
  const markPx = size ?? (form === "stacked" ? STACKED_MARK_PX : MARK_PX);
  return (
    <span className={`${styles.lockup} ${styles[form]}`} style={{ fontSize: markPx }}>
      <BrandMark size={markPx} />
      <span className={styles.wordmark}>
        Telcoin<b>Poker</b>
      </span>
    </span>
  );
}
