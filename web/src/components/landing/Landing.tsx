import Link from "next/link";
import { TRUST_FACTS } from "../table/Banners";
import styles from "./Landing.module.css";
import { TableScene } from "./TableScene";

/** The lobby's column that starts with the get-started steps and goes on with the table list. */
const START_HREF = "#tables";

// Never folded. Each fact links to the place on /about that says it in full.
const FACTS = [
  { fact: "Test chips are free and have no value.", href: "/about#chips" },
  { fact: TRUST_FACTS[0], href: "/about#trust" },
  { fact: "The contracts are not audited.", href: "/about#trust" },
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
          <h1 id="landing-title" className={styles.headline}>
            Poker where every bet is on a public chain
          </h1>
          <p className={styles.support}>The contract, not the operator, decides who wins each hand.</p>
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

      <ul className={styles.facts} aria-label="Before you play">
        {FACTS.map(({ fact, href }) => (
          <li key={fact}>
            <Link href={href}>{fact}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
