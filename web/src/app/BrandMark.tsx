import styles from "../components/brand/BrandLockup.module.css";

/**
 * A spade cut as one block of the chain, under the lamp over the table: the lid catches the light, one side is in shade,
 * and the stem is the light on the felt. The same drawing as public/favicon.svg.
 * MARK_SHADE is the whole spade; the side and the lid lie on it, so no seam shows the ground between the faces.
 */
export const MARK_SHADE = "M32 4C26 13.5 8 17.5 8 31.5C8 39 12 47 19.5 47C23.9 47 29.4 43.5 32 37.5C34.6 43.5 40.1 47 44.5 47C52 47 56 39 56 31.5C56 17.5 38 13.5 32 4Z";
export const MARK_SIDE = "M50.82 19.96L32 30.5L32 37.5C34.6 43.5 40.1 47 44.5 47C52 47 56 39 56 31.5C56 26.68 53.87 23.04 50.82 19.96Z";
export const MARK_LIGHT = "M32 4C28.07 10.23 18.97 14.09 13.18 19.96L32 30.5L50.82 19.96C45.03 14.09 35.93 10.23 32 4ZM30.7 45.6L33.3 45.6L44 60L20 60Z";

const MARK_PX = 28;
const STACKED_MARK_PX = 56;

/** Decorative: the name stands next to it, or on the link around it. */
export function BrandMark({ size = MARK_PX }: { size?: number }) {
  return (
    <svg viewBox="4 4 56 56" width={size} height={size} aria-hidden="true" focusable="false">
      <path fill="var(--brass-500)" d={MARK_SHADE} />
      <path fill="var(--brass-600)" d={MARK_SIDE} />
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
