import type { Metadata } from "next";
import { TRUST_FACTS } from "../../components/table/Banners";
import { PROJECT_URL } from "../../lib/site";
import styles from "../Prose.module.css";

export const metadata: Metadata = {
  title: "About",
  description: "What TelcoinPoker is, how a hand works on chain, and what you have to trust the operator with.",
};

// Each sentence states what PLAN 3.12 and the contracts do; change them together.
export default function AboutPage() {
  return (
    <article className={styles.prose}>
      <h1>About TelcoinPoker</h1>
      <p>
        TelcoinPoker is a poker room for no-limit hold&apos;em on Telcoin&apos;s Adiri testnet. It is a test of an idea: a poker game in which the
        blinds, the bets, the deals and the results are transactions on a public chain.
      </p>
      <p className={styles.notice}>You play with test TEL. It has no value, and it cannot be bought here or cashed out for money.</p>

      <p>
        On the testnet the site counts in chips, a display unit of test TEL: 10,000,000 chips = 1 test TEL. Chips have no value and are not a currency.
        Your wallet shows the same amounts in TEL.
      </p>

      <h2>How a hand works</h2>
      <ol>
        <li>You add test TEL to your lobby balance, which a contract holds under your address. A buy-in moves part of it to the table.</li>
        <li>Each hand opens with a transaction that fixes the hash of the server&apos;s secret seed. Only then do the players add their own seeds.</li>
        <li>The deck is computed from all those seeds together.</li>
        <li>Your session key signs your folds, calls and raises, and the server sends each one to the chain. A small fee per hand repays the gas.</li>
        <li>After the last bet the server reveals its seed. The contract rebuilds the deck, checks the cards, ranks the hands and pays the pot.</li>
        <li>If the server stops during a hand, a player can void the hand after any open turns are timed out and a waiting time has passed. Every chip bet in
          it then goes back.</li>
      </ol>

      <h2>House bots and test TEL</h2>
      <p>
        Some tables have house bots. They are programs, not people. The operator runs them, and they are labeled wherever their seat is shown. They sit
        down when a visitor sits and leave when no visitor is seated. The operator&apos;s server can see live cards, at those tables as at any other.
      </p>
      <p>Where the server offers it, a signed-in account can claim test TEL once. It is test TEL and has no value.</p>

      <h2>What you should know before you trust it</h2>
      <ul>
        {TRUST_FACTS.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
        <li>The contracts are not audited.</li>
      </ul>

      <h2>The code</h2>
      <p>
        The project is <a href={PROJECT_URL}>on GitHub</a>, where you can read the contracts and report a problem.
      </p>
    </article>
  );
}
