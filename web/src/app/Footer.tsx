import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import Link from "next/link";
import { TRUST_FACTS } from "../components/table/Banners";
import styles from "./Footer.module.css";

/** The fourth fact is about the session key, which a visitor meets only at a table. */
const FOOTER_FACTS = TRUST_FACTS.slice(0, 3);

/** Says only what this build can back: the network when the table service reports it, and the trust facts of UI-DESIGN 11.1. */
export function Footer({ chainId }: { chainId: number | null }) {
  return (
    <footer className={`site-footer ${styles.footer}`}>
      <div className={styles.inner}>
        {String(chainId) === ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID ? (
          <p className={styles.network} data-testid="footer-network">
            Adiri testnet. Test TEL has no value.
          </p>
        ) : null}
        <p>{FOOTER_FACTS.join(" ")}</p>
        <nav className={styles.links} aria-label="About this site">
          <Link href="/about">About</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </div>
    </footer>
  );
}
