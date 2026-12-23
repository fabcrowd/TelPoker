import Link from "next/link";
import { BrandLockup } from "../../app/BrandMark";
import { PROJECT_URL } from "../../lib/site";
import { TRUST_FACTS } from "../table/Banners";
import styles from "./Landing.module.css";
import { TableScene } from "./TableScene";

/** The lobby's column that starts with the get-started steps and goes on with the table list. */
const START_HREF = "#tables";

// Each sentence states what /about says in full; change them together.
const HAND_ON_CHAIN = [
  { title: "The hand opens", text: "A transaction fixes the hash of the server's secret seed. Only then do the players add their own seeds." },
  { title: "Cards are dealt", text: "The deck is computed from all those seeds together." },
  { title: "Players act", text: "Your session key signs each fold, call and raise, and the server sends it to the chain." },
  { title: "The hand settles", text: "The server reveals its seed. The contract rebuilds the deck, ranks the hands and pays the pot." },
];

/** What a visitor with no session sees above the lobby. Its headline is the page's h1, so the lobby below takes titleLevel 2. */
export function Landing() {
  return (
    <div className={styles.landing} data-testid="landing">
      <section className={styles.hero} aria-labelledby="landing-title">
        <div className={styles.art}>
          <TableScene />
        </div>
        <div className={styles.pitch}>
          <p className={styles.brand}>
            <BrandLockup />
          </p>
          <h1 id="landing-title" className={styles.headline}>
            Poker where every bet is on a public chain
          </h1>
          <p className={styles.support}>
            The contract, not the operator, decides who wins each hand. This is a testnet: the chips are free and have no value.
          </p>
          <div className={styles.actions}>
            <a href={START_HREF} className="btn">
              Take a seat
            </a>
            <Link href="/about" className="btn btn-secondary">
              How it works
            </Link>
          </div>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="landing-hand">
        <h2 id="landing-hand" className={styles.title}>
          How a hand lives on the chain
        </h2>
        <ol className={styles.line}>
          {HAND_ON_CHAIN.map(({ title, text }) => (
            <li key={title}>
              <h3 className={styles.stepTitle}>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
        <Link href="/about" className={styles.next}>
          Read how a hand works
        </Link>
      </section>

      <section className={`${styles.section} ${styles.split}`} aria-labelledby="landing-trust">
        <h2 id="landing-trust" className={styles.title}>
          What you should know before you trust it
        </h2>
        <div>
          <ul className={styles.facts}>
            {TRUST_FACTS.map((fact) => (
              <li key={fact}>{fact}</li>
            ))}
            <li>The contracts are not audited.</li>
          </ul>
          <a href={PROJECT_URL} className={styles.next}>
            Read the contracts on GitHub
          </a>
        </div>
      </section>

      <section className={`${styles.section} ${styles.split}`} aria-labelledby="landing-cost">
        <h2 id="landing-cost" className={styles.title}>
          What it costs to try
        </h2>
        <div className={styles.cost}>
          <p className={styles.answer}>Nothing. You need a wallet, and test chips are free.</p>
          <p>This site sends them to your wallet: sign in and press Claim. You need no TEL of your own and no faucet.</p>
          <p>Signing in is one signature: no gas and no transaction. Test chips cannot be bought here or cashed out for money.</p>
          <a href={START_HREF} className="btn">
            Take a seat
          </a>
          <a href="#faq" className={styles.next}>
            Read the common questions
          </a>
        </div>
      </section>
    </div>
  );
}
