import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import Link from "next/link";
import { TRUST_FACTS } from "../components/table/Banners";
import { PROJECT_URL } from "../lib/site";
import { BrandLockup } from "./BrandMark";
import styles from "./Footer.module.css";

/** The fourth fact is about the session key, which a visitor meets only at a table. */
const FOOTER_FACTS = TRUST_FACTS.slice(0, 3);

/** Says only what this build can back: the network when the table service reports it, and the trust facts of UI-DESIGN 11.1. */
export function Footer({ chainId }: { chainId: number | null }) {
  return (
    <footer className={`site-footer ${styles.footer}`}>
      <div className={styles.inner}>
        <div className={styles.top}>
          <div className={styles.brand}>
            <BrandLockup />
            <p>No-limit hold&apos;em. Every blind, bet, deal and result is a transaction on a public chain.</p>
          </div>
          <nav className={styles.links} aria-label="About this site">
            <Link href="/leaderboard">Leaderboard</Link>
            <Link href="/about">About</Link>
            <Link href="/terms">Terms</Link>
            <a href={PROJECT_URL}>GitHub</a>
          </nav>
        </div>
        <div className={styles.facts}>
          <p>{FOOTER_FACTS.join(" ")}</p>
          {String(chainId) === ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID ? (
            <p className={styles.network} data-testid="footer-network">
              Adiri testnet. Test TEL has no value.
            </p>
          ) : null}
        </div>
      </div>
    </footer>
  );
}
