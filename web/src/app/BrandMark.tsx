import styles from "../components/brand/BrandLockup.module.css";

/** A spade that is also the lamp over the table: the body is the shade, the stem is its light. The same drawing as public/favicon.svg. */
export const MARK_SHADE = "M32 4C28.5 14 8 22.500 8 34.500 8 40 12 43 17.500 43h29C52 43 56 40 56 34.500 56 22.500 35.500 14 32 4Z";
export const MARK_LIGHT = "M26 47.500h12L47 60H17Z";

const MARK_PX = 28;
const STACKED_MARK_PX = 56;

/** Decorative: the name stands next to it, or on the link around it. */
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
