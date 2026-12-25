import Link from "next/link";
import styles from "./Learn.module.css";

// Each sentence states what packages/shared/src/engine/betting.ts does; change them together.
// `button` and `look` picture the table's button (ActionBar.tsx): Check and Call share the middle one, and all-in is the raise button.
const MOVES = [
  { name: "Fold", button: "Fold", look: "fold", text: "Give up the hand, along with the chips you have already put in." },
  { name: "Check", button: "Check", look: "call", text: "Stay in without adding chips, when you have no bet to match." },
  { name: "Call", button: "Call", look: "call", text: "Match the current bet, or put in all you have if that is less." },
  { name: "Bet or raise", button: "Raise", look: "raise", text: "Go above the current bet by at least the last bet or raise, and never less than the big blind, unless you are going all-in." },
  { name: "All-in", button: "All-in", look: "raise", text: "Put in every chip you have, and you can still win the part of the pot you paid into." },
] as const;

export function Moves() {
  return (
    <>
      <dl className={styles.moves}>
        {MOVES.map((move) => (
          <div key={move.name}>
            <dt>
              <span className={`tp-action ${move.look} ${styles.picture}`} aria-hidden="true">
                {move.button}
              </span>
              {move.name}
            </dt>
            <dd>{move.text}</dd>
          </div>
        ))}
      </dl>
      <p>When your timer runs out, you check if that is free and fold if it is not.</p>
      <Link className={styles.more} href="/help#q-time-out">
        What missed turns do to your seat
      </Link>
      {/* The keys ActionBar.tsx binds. */}
      <p>
        With a keyboard: <kbd>F</kbd> folds, <kbd>C</kbd> checks or calls, and <kbd>R</kbd> goes to the amount box, where <kbd>Enter</kbd> sends your bet or raise. Press <kbd>F</kbd> twice to fold when checking is free, and <kbd>Enter</kbd> twice to bet all-in.
      </p>
    </>
  );
}
