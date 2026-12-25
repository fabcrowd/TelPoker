import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./Learn.module.css";

interface Word {
  /** The address of the word: /learn#<id>. Other pages may link to it. */
  id: string;
  word: string;
  text: string;
  /** The idea's home elsewhere, linked rather than told again. */
  more?: ReactNode;
}

const link = (href: string, text: string): ReactNode => (
  <Link className={styles.more} href={href}>
    {text}
  </Link>
);

const WORDS: readonly Word[] = [
  { id: "blinds", word: "Blinds (small and big)", text: "Two forced bets posted before the cards are dealt. The big blind is the larger one." },
  { id: "button", word: "Button", text: "The marker that moves each hand and sets who posts the blinds." },
  { id: "buy-in", word: "Buy-in", text: "The chips you bring to a table when you sit down." },
  { id: "stack", word: "Stack", text: "The chips you have at a table." },
  { id: "pot", word: "Pot", text: "The chips bet in a hand. The winner takes them, less any rake, which is the table's cut." },
  { id: "side-pot", word: "Side pot", text: "A separate pot for bets above an all-in. The all-in player cannot win it." },
  { id: "all-in", word: "All-in", text: "Having every chip of your stack in the pot." },
  { id: "showdown", word: "Showdown", text: "The comparing of hands among the players still in when the betting ends." },
  { id: "kicker", word: "Kicker", text: "A side card that can break a tie, like the 9 in the example above." },
  { id: "pot-odds", word: "Pot odds", text: "Your call as a share of the pot after you call. Calling 100 into a pot of 300 is 25%." },
  { id: "chips", word: "Chips", text: "The unit the table shows amounts in.", more: link("/about#chips", "About chips") },
  { id: "lobby-balance", word: "Lobby balance", text: "Chips a contract holds for you, ready to take to a table.", more: link("/help#q-leave", "How to cash out") },
  { id: "hand-fee", word: "Hand fee", text: "A small fee for each hand you are dealt into, which pays the network's costs. The table's Cashier shows it." },
  { id: "session-key", word: "Session key", text: "Something your browser makes so that you can play.", more: link("/help#q-session-key", "What a session key is") },
  { id: "bot", word: "Bot", text: "A computer player, not a person.", more: link("/about#house-bots", "About the bots here") },
];

export function Glossary() {
  return (
    <dl className={styles.glossary}>
      {WORDS.map(({ id, word, text, more }) => (
        <div key={id} id={id}>
          <dt>{word}</dt>
          <dd>
            {text}
            {more}
          </dd>
        </div>
      ))}
    </dl>
  );
}
