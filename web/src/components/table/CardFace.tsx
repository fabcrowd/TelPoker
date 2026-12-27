import { memo, type CSSProperties } from "react";
import styles from "./Table.module.css";

const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
const RANK_NAMES = ["two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "jack", "queen", "king", "ace"];
// Display convention only: the engine uses the suit just to detect flushes (suit = floor(card / 13)).
const SUITS = ["c", "d", "h", "s"] as const;
const SUIT_NAMES = { c: "clubs", d: "diamonds", h: "hearts", s: "spades" } as const;
// Our own suit shapes, never font glyphs, so they look the same on every system (UI-DESIGN 3.3).
const SUIT_PATHS = {
  s: "M12 2C12 2 3 9.6 3 14.3 3 17 5.1 19 7.6 19c1.5 0 2.8-.7 3.6-1.8L9.8 22h4.4l-1.4-4.8c.8 1.1 2.1 1.8 3.6 1.8 2.5 0 4.6-2 4.6-4.7C21 9.6 12 2 12 2z",
  h: "M12 21.5C12 21.5 2.5 14.6 2.5 8.6 2.5 5.5 4.9 3.2 7.8 3.2c1.7 0 3.2.8 4.2 2.2 1-1.4 2.5-2.2 4.2-2.2 2.9 0 5.3 2.3 5.3 5.4 0 6-9.5 12.9-9.5 12.9z",
  c: "M12 2.2a4.4 4.4 0 0 1 3.6 6.9 4.4 4.4 0 1 1-2.5 7.4L14.4 22H9.6l1.3-5.5a4.4 4.4 0 1 1-2.5-7.4A4.4 4.4 0 0 1 12 2.2z",
  d: "M12 1.8 20 12 12 22.2 4 12z",
} as const;

/** Rank and suit in one line of text, for a button. It carries no data-card: it is no card on the table. */
export function CardText({ card }: { card: number }) {
  const suit = SUITS[Math.floor(card / 13)] ?? "s";
  return (
    <span className={styles.cardText}>
      {RANKS[card % 13]}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={SUIT_PATHS[suit]} /></svg>
    </span>
  );
}

export const suitOf = (card: number): "c" | "d" | "h" | "s" => SUITS[Math.floor(card / 13)] ?? "s";

export function cardLabel(card: number): string {
  const suit = SUITS[Math.floor(card / 13)] ?? "s";
  return `${RANKS[card % 13] ?? "?"}${suit}`;
}

export function cardName(card: number): string {
  const suit = SUITS[Math.floor(card / 13)] ?? "s";
  return `${RANK_NAMES[card % 13] ?? "?"} of ${SUIT_NAMES[suit]}`;
}

export interface CardFaceProps {
  /** Null draws a card back: it carries no data-card, so a hidden card is never mistaken for a shown one. */
  card: number | null;
  testId?: string;
  className?: string;
  dim?: boolean;
  /** One of the winning five: lifted, with a brass outline. */
  win?: boolean;
  style?: CSSProperties;
  /** Set only on a card shown from the settled hand's result: the hand id it belongs to. The browser run allows a card outside its usual places only with this attribute. */
  revealedHand?: string;
}

export const CardFace = memo(function CardFace({ card, testId, className = "", dim = false, win = false, style, revealedHand }: CardFaceProps) {
  if (card === null) {
    return <span className={`tp-card back ${className}`} data-testid={testId} style={style} role="img" aria-label="Card, face down" />;
  }
  const suit = SUITS[Math.floor(card / 13)] ?? "s";
  const path = <path d={SUIT_PATHS[suit]} />;
  return (
    <span className={`tp-card ${suit} ${win ? "win" : dim ? "dim" : ""} ${className}`} data-testid={testId} style={style} data-card={card} data-revealed-hand={revealedHand} role="img" aria-label={cardName(card)}>
      <span className="rk">{RANKS[card % 13]}</span>
      <svg className="st" viewBox="0 0 24 24" aria-hidden="true">{path}</svg>
      <svg className="pip" viewBox="0 0 24 24" aria-hidden="true">{path}</svg>
    </span>
  );
});
