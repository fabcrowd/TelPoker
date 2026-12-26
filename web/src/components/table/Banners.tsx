import Link from "next/link";

/** The four trust facts of UI-DESIGN 11.1, word for word. They are never softened. */
export const TRUST_FACTS = [
  "The operator can see live cards in v1.",
  "Every card becomes public after the hand settles.",
  "We never sell TEL.",
  "The session key moves TEL only between your lobby balance and tables.",
] as const;

export function TestnetBanner() {
  return (
    <p className="tp-testnet" data-testid="testnet-banner">
      Adiri testnet. Test TEL has no value.
    </p>
  );
}

export function TrustFacts() {
  return (
    <section className="tp-panel" style={{ padding: 16 }} data-testid="trust-note" aria-label="How this table works">
      <h2 className="t-h3">How this table works</h2>
      <ul className="t-small c-2" style={{ paddingLeft: 18, margin: "8px 0" }}>
        {TRUST_FACTS.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <p className="t-small c-3">
        The contract ranks the hands and pays the pot of every hand that settles. You can always leave, and if the operator stops, you can exit without it.{" "}
        <Link href="/how-a-hand-is-checked" target="_blank" rel="noopener">
          What the operator can do
        </Link>
      </p>
    </section>
  );
}
