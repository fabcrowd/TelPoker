import type { Metadata } from "next";
import { InfoPage, type InfoSection } from "../../components/prose/InfoPage";
import { TRUST_FACTS } from "../../components/table/Banners";
import { PROJECT_URL } from "../../lib/site";
import styles from "./About.module.css";

export const metadata: Metadata = {
  title: "About",
  description: "What TelcoinPoker is, how a hand works on chain, and what you have to trust the operator with.",
};

// Each sentence states what PLAN 3.12 and the contracts do; change them together.
const HAND_STEPS = [
  {
    title: "Buy in",
    text: "You add test TEL to your lobby balance, which a contract holds under your address. A buy-in moves part of it to the table.",
  },
  {
    title: "Open the hand",
    text: "Each hand opens with a transaction that fixes the hash of the server's secret seed. Only then do the players add their own seeds.",
  },
  { title: "Build the deck", text: "The deck is computed from all those seeds together." },
  {
    title: "Bet",
    text: "Your session key signs your folds, calls and raises, and the server sends each one to the chain. A small fee per hand repays the gas.",
  },
  {
    title: "Settle",
    text: "After the last bet the server reveals its seed. The contract rebuilds the deck, checks the cards, ranks the hands and pays the pot.",
  },
] as const;

const SECTIONS: readonly InfoSection[] = [
  {
    id: "trust",
    title: "What you should know before you trust it",
    body: (
      <ul className={styles.facts}>
        {TRUST_FACTS.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
        <li>The contracts are not audited.</li>
      </ul>
    ),
  },
  {
    id: "how-a-hand-works",
    title: "How a hand works",
    body: (
      <>
        <ol className={styles.steps}>
          {HAND_STEPS.map((step) => (
            <li key={step.title}>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
            </li>
          ))}
        </ol>
        <div className={styles.aside}>
          <h3>If the server stops during a hand</h3>
          <p>
            A player can void the hand after any open turns are timed out and a waiting time has passed. Every chip bet in it then goes back.
          </p>
        </div>
      </>
    ),
  },
  {
    id: "chips",
    title: "Chips and test TEL",
    body: (
      <>
        <p>
          On the testnet the site counts in chips, a display unit of test TEL: 10,000,000 chips = 1 test TEL. Chips have no value and are not a
          currency. Your wallet shows the same amounts in TEL.
        </p>
        <p>Where the server offers it, a signed-in account can claim test TEL once. It is test TEL and has no value.</p>
      </>
    ),
  },
  {
    id: "house-bots",
    title: "House bots",
    body: (
      <>
        <p>
          Some tables have house bots. They are programs, not people. The operator runs them, and they are labeled wherever their seat is shown. They
          sit down when a visitor sits and leave when no visitor is seated.
        </p>
        <p>The operator&apos;s server can see live cards, at those tables as at any other.</p>
      </>
    ),
  },
  {
    id: "code",
    title: "The code",
    body: (
      <p>
        The project is <a href={PROJECT_URL}>on GitHub</a>, where you can read the contracts and report a problem.
      </p>
    ),
  },
];

export default function AboutPage() {
  return (
    <InfoPage
      title="About TelcoinPoker"
      lead="TelcoinPoker is a poker room for no-limit hold'em on Telcoin's Adiri testnet. It is a test of an idea: a poker game in which the blinds, the bets, the deals and the results are transactions on a public chain."
      notice={{ first: "You play with test TEL.", rest: "It has no value, and it cannot be bought here or cashed out for money." }}
      sections={SECTIONS}
    />
  );
}
