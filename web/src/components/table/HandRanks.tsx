import { Fold } from "../Fold";
import { CardText } from "./CardFace";
import styles from "./Table.module.css";

interface HandRank {
  /** As `handName` of lib/table/handName.ts returns it: the current hand's row is found by it. */
  name: string;
  /** suit * 13 + rank: suits c, d, h, s; rank 0 is the two and 12 the ace. */
  cards: readonly number[];
  text: string;
}

/** The ten hand kinds, best first. */
export const HAND_RANKS: readonly HandRank[] = [
  { name: "Royal flush", cards: [51, 50, 49, 48, 47], text: "Ace down to ten, all one suit." },
  { name: "Straight flush", cards: [33, 32, 31, 30, 29], text: "Five in a row, all one suit." },
  { name: "Four of a kind", cards: [10, 23, 36, 49, 2], text: "Four cards of one rank." },
  { name: "Full house", cards: [9, 22, 35, 45, 6], text: "Three of one rank and two of another." },
  { name: "Flush", cards: [24, 21, 18, 16, 13], text: "Five of one suit, not in a row." },
  { name: "Straight", cards: [45, 31, 17, 3, 41], text: "Five in a row, mixed suits." },
  { name: "Three of a kind", cards: [5, 18, 31, 50, 1], text: "Three cards of one rank." },
  { name: "Two pair", cards: [51, 38, 17, 4, 36], text: "Two different pairs." },
  { name: "Pair", cards: [34, 8, 51, 19, 2], text: "Two cards of one rank." },
  { name: "High card", cards: [12, 22, 33, 43, 1], text: "None of the above: your highest card plays." },
];

interface HandRanksProps {
  /** The name of the viewer's hand right now; its row is marked. */
  current?: string | null;
  /** Inside a block that has its own title (a common question): no panel and no heading. */
  plain?: boolean;
  /** "page": set at a page's body size inside a section that names it, so no panel, heading or name of its own. */
  size?: "page";
}

export function HandRanks({ current = null, plain = false, size }: HandRanksProps) {
  const page = size === "page";
  const body = (
    <>
      <p className={`t-small c-2 ${styles.rankText}`}>Your best five cards count: any mix of your two and the five on the table.</p>
      <ol className={styles.rankList}>
        {HAND_RANKS.map(({ name, cards, text }) => (
          <li key={name} className={styles.rankRow} aria-current={name === current ? "true" : undefined}>
            <div className={styles.rankHead}>
              <strong>{name}</strong>
              <span className={styles.rankCards} data-cards="">
                {cards.map((card) => (
                  <CardText key={card} card={card} />
                ))}
              </span>
              {name === current ? (
                <span className={styles.rankNow} data-testid="hand-ranks-current">
                  Your hand now
                </span>
              ) : null}
            </div>
            <p className={`t-small c-2 ${styles.rankText}`}>{text}</p>
          </li>
        ))}
      </ol>
      <p className={`t-small c-2 ${styles.rankText}`}>Two hands of the same kind: the cards that make the hand decide first (three kings beat three nines), then the other cards. Exactly equal hands split the pot. Suits never break a tie.</p>
      <p className={`t-small c-2 ${styles.rankText}`}>An ace can also be the low end of a straight: A 2 3 4 5, the lowest straight.</p>
    </>
  );
  return (
    <section
      className={page ? `${styles.ranks} ${styles.ranksPage}` : plain ? styles.ranks : `tp-panel ${styles.ranks} ${styles.ranksPanel}`}
      data-testid="hand-ranks"
      aria-label={page ? undefined : "Which hand wins"}
    >
      {plain || page ? (
        body
      ) : (
        <Fold summary={<h2 className="t-h3">Which hand wins</h2>}>
          <div className={styles.ranks}>{body}</div>
        </Fold>
      )}
    </section>
  );
}
