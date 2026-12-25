import { CardFace } from "../table/CardFace";
import styles from "./Learn.module.css";

// One example hand, in the card numbers of CardFace: suit * 13 + rank, suits c, d, h, s; rank 0 is the two.
const HOLE = [51, 24] as const; // ace of spades, king of diamonds
const BOARD = [11, 31, 39, 25, 7] as const; // king of clubs, seven of hearts, two of spades, ace of diamonds, nine of clubs
const BEST_FIVE: ReadonlySet<number> = new Set([51, 25, 24, 11, 7]);

/** The shared cards dealt so far, with an empty place for each card still to come. */
function Board({ dealt, mark = false }: { dealt: number; mark?: boolean }) {
  return (
    <span className={styles.cards}>
      {BOARD.map((card, i) =>
        i < dealt ? <CardFace key={card} card={card} win={mark && BEST_FIVE.has(card)} dim={mark && !BEST_FIVE.has(card)} /> : <span key={card} className="tp-card slot" />,
      )}
    </span>
  );
}

const STEPS = [
  {
    title: "Blinds and the button",
    text: "The button marks one seat and moves on each hand. The next two seats post the blinds, forced bets that start the pot; with two players, the button posts the small one.",
    drawing: (
      <div className={styles.drawing} role="img" aria-label="The dealer button, marked D, then the small blind, one chip marked SB, and the big blind, two chips marked BB.">
        <span className={styles.marker}>
          <span className="tp-dealer">D</span>
        </span>
        <span className={styles.marker}>
          <span className="tp-chipstack">
            <span className="tp-chip v1k" />
          </span>
          SB
        </span>
        <span className={styles.marker}>
          <span className="tp-chipstack">
            <span className="tp-chip v1k" />
            <span className="tp-chip v1k" />
          </span>
          BB
        </span>
      </div>
    ),
  },
  {
    title: "Your two cards",
    // Who starts a round: applyDeal in packages/shared/src/engine/hand.ts.
    text: "Each player gets two cards, called hole cards. The first round of betting starts with the player after the big blind.",
    drawing: (
      <div className={styles.drawing} role="img" aria-label="Your two cards: ace of spades, king of diamonds.">
        <span className={styles.cards}>
          {HOLE.map((card) => (
            <CardFace key={card} card={card} />
          ))}
        </span>
      </div>
    ),
  },
  {
    title: "The flop",
    text: "Three shared cards are dealt face up. From now on, betting starts with the first player after the button who can bet.",
    drawing: (
      <div className={styles.drawing} role="img" aria-label="The flop: king of clubs, seven of hearts, two of spades.">
        <Board dealt={3} />
      </div>
    ),
  },
  {
    title: "The turn",
    text: "A fourth shared card is dealt, then another round of betting.",
    drawing: (
      <div className={styles.drawing} role="img" aria-label="The turn adds the ace of diamonds.">
        <Board dealt={4} />
      </div>
    ),
  },
  {
    title: "The river",
    text: "The fifth shared card is dealt, then the last round of betting.",
    drawing: (
      <div className={styles.drawing} role="img" aria-label="The river adds the nine of clubs.">
        <Board dealt={5} />
      </div>
    ),
  },
  {
    title: "The showdown",
    text: (
      <>
        If two or more players are still in, each pot and <a href="#side-pot">side pot</a> goes to the best hand that paid into it, and ties split it. If everyone else folds earlier, the last player wins without showing.
      </>
    ),
    drawing: (
      <figure className={styles.figure}>
        <div className={styles.drawing} role="img" aria-label="Your best five: ace of spades, ace of diamonds, king of diamonds, king of clubs and nine of clubs.">
          <span className={styles.cards}>
            {HOLE.map((card) => (
              <CardFace key={card} card={card} win />
            ))}
          </span>
          <Board dealt={5} mark />
        </div>
        <figcaption>Your best five: two aces, two kings and the 9.</figcaption>
      </figure>
    ),
  },
] as const;

export function HandSteps() {
  return (
    <ol className={styles.steps}>
      {STEPS.map((step) => (
        <li key={step.title}>
          <div>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
          </div>
          {step.drawing}
        </li>
      ))}
    </ol>
  );
}
