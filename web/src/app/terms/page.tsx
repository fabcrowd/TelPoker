import type { Metadata } from "next";
import { PROJECT_URL } from "../../lib/site";
import styles from "../Prose.module.css";

export const metadata: Metadata = {
  title: "Testnet terms",
  description: "The terms for using the TelcoinPoker testnet: test tokens only, no warranty, and balances that can be lost.",
};

export default function TermsPage() {
  return (
    <article className={styles.prose}>
      <h1>Testnet terms</h1>
      <p className={styles.notice}>These terms cover a test on the Adiri testnet. They are not a gambling license and not legal advice.</p>
      <ul>
        <li>
          <strong>No real money.</strong> Play uses test TEL only. Test TEL has no value, and nothing you win or lose here can be exchanged for money.
        </li>
        <li>
          <strong>No warranty.</strong> The site and its contracts are provided as they are, without any warranty. The contracts are not audited. The
          site may be wrong, slow or offline at any time.
        </li>
        <li>
          <strong>Play may be reset.</strong> We may redeploy the contracts, close tables or clear statistics without notice. Your test balances may be
          lost when that happens.
        </li>
        <li>
          <strong>Your local law.</strong> Do not use this site where online poker with test tokens would be unlawful for you.
        </li>
        <li>
          <strong>No player checks or limits.</strong> This testnet site has no location check, no identity check, no deposit limits and no
          self-exclusion tool.
        </li>
        <li>
          <strong>Age.</strong> You must be 18 or older to use this site.
        </li>
        <li>
          <strong>Public data.</strong> Your wallet address and every hand you play are written to a public chain, where they cannot be deleted.
        </li>
      </ul>
      <h2>Contact</h2>
      <p>
        Reach us through <a href={PROJECT_URL}>the project&apos;s GitHub</a>.
      </p>
    </article>
  );
}
