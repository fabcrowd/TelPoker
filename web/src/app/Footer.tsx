import { ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import Link from "next/link";
import { TRUST_FACTS } from "../components/table/Banners";
import { COMMUNITY_URL, PROJECT_URL } from "../lib/site";
import { BrandLockup } from "./BrandMark";
import styles from "./Footer.module.css";

/** The fourth fact is about the session key, which a visitor meets only at a table. */
const FOOTER_FACTS = TRUST_FACTS.slice(0, 3);

const COLUMNS: readonly { title: string; links: readonly { href: string; label: string }[] }[] = [
  {
    title: "Play",
    links: [
      { href: "/", label: "Cash games" },
      { href: "/leaderboard", label: "Leaderboard" },
      { href: "/practice", label: "Practice table" },
      { href: "/learn", label: "How to play" },
    ],
  },
  {
    title: "Help",
    links: [
      { href: "/help#questions", label: "Common questions" },
      { href: "/help#setup", label: "Check my setup" },
      { href: "/about", label: "How it works" },
      { href: "/how-a-hand-is-checked", label: "How a hand is checked" },
      { href: COMMUNITY_URL, label: "Telegram group" },
    ],
  },
  {
    title: "Project",
    links: [
      { href: "/terms", label: "Terms" },
      { href: PROJECT_URL, label: "GitHub" },
    ],
  },
];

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
            {COLUMNS.map(({ title, links }) => (
              <div key={title}>
                <p className={styles.column} id={`footer-${title.toLowerCase()}`}>
                  {title}
                </p>
                <ul aria-labelledby={`footer-${title.toLowerCase()}`}>
                  {links.map(({ href, label }) => (
                    <li key={href}>{href.startsWith("https://") ? <a href={href}>{label}</a> : <Link href={href}>{label}</Link>}</li>
                  ))}
                </ul>
              </div>
            ))}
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
