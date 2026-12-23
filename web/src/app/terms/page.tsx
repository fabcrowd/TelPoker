import type { Metadata } from "next";
import { InfoPage, type InfoSection } from "../../components/prose/InfoPage";
import { PROJECT_URL } from "../../lib/site";

export const metadata: Metadata = {
  title: "Testnet terms",
  description: "The terms for using the TelcoinPoker testnet: test tokens only, no warranty, and balances that can be lost.",
};

const CLAUSES: readonly InfoSection[] = [
  {
    id: "no-real-money",
    title: "No real money",
    body: <p>Play uses test TEL only. Test TEL has no value, and nothing you win or lose here can be exchanged for money.</p>,
  },
  {
    id: "no-warranty",
    title: "No warranty",
    body: (
      <p>
        The site and its contracts are provided as they are, without any warranty. The contracts are not audited. The site may be wrong, slow or
        offline at any time.
      </p>
    ),
  },
  {
    id: "resets",
    title: "Play may be reset",
    body: (
      <p>
        We may redeploy the contracts, close tables or clear statistics without notice. Your test balances may be lost when that happens.
      </p>
    ),
  },
  {
    id: "local-law",
    title: "Your local law",
    body: <p>Do not use this site where online poker with test tokens would be unlawful for you.</p>,
  },
  {
    id: "no-player-checks",
    title: "No player checks or limits",
    body: <p>This testnet site has no location check, no identity check, no deposit limits and no self-exclusion tool.</p>,
  },
  {
    id: "age",
    title: "Age",
    body: <p>You must be 18 or older to use this site.</p>,
  },
  {
    id: "public-data",
    title: "Public data",
    body: <p>Your wallet address and every hand you play are written to a public chain, where they cannot be deleted.</p>,
  },
  {
    id: "chat",
    title: "Chat",
    body: (
      <p>
        Anyone can read the player chat, and your username shows beside what you write. We delete messages after about 30 days; backups may hold them a little longer. We may remove a message
        or stop an account from writing. Do not discuss a hand that is still being played.
      </p>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <p>
        Reach us through <a href={PROJECT_URL}>the project&apos;s GitHub</a>.
      </p>
    ),
  },
];

export default function TermsPage() {
  return (
    <InfoPage
      title="Testnet terms"
      lead="The terms for using the TelcoinPoker testnet: test tokens only, no warranty, and balances that can be lost."
      notice={{ first: "These terms cover a test on the Adiri testnet.", rest: "They are not a gambling license and not legal advice." }}
      sections={CLAUSES}
    />
  );
}
