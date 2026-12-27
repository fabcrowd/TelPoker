import type { Metadata } from "next";
import Link from "next/link";
import { InfoPage, type InfoSection } from "../../components/prose/InfoPage";
import { TRUST_FACTS } from "../../components/table/Banners";
import { PAGE_DESCRIPTIONS, PROJECT_URL } from "../../lib/site";
import styles from "./About.module.css";

export const metadata: Metadata = { title: "About", description: PAGE_DESCRIPTIONS.about };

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
            Read <Link href="/help#q-table-stops">how to get your chips back</Link>.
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
          On the testnet the site counts in chips, a display unit of test TEL: 10,000,000 chips = 1 test TEL. Chips are free, have no value and are not a
          currency. Your wallet shows the same amounts in TEL.
        </p>
        <p>
          Read <Link href="/help#q-get-chips">how to get chips</Link>.
        </p>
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
        <p>The operator can see live cards in v1. That holds at those tables as at any other.</p>
        <p>
          Wherever it controls a seat, bot or not, it can <Link href="/how-a-hand-is-checked">choose the deck</Link>.
        </p>
      </>
    ),
  },
  {
    id: "code",
    title: "The code",
    body: (
      <>
        <p>
          The project is <a href={PROJECT_URL}>on GitHub</a>, where you can read the contracts and report a problem.
        </p>
        <p>
          On phones this site uses the program MetaMask Connect, © ConsenSys Software Inc., under its license for non-commercial use, which includes use
          with no more than 10,000 monthly users.
        </p>
      </>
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
