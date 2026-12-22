import type { TxRecord } from "../../lib/table/tx";
import { explorerTxUrl } from "../../lib/table/tx";
import styles from "./Table.module.css";

// The seal changes shape with the step, so it never relies on colour (UI-DESIGN 5.10).
const SEAL = { sent: "sent", included: "included", failed: "failed" } as const;
const LABEL = { sent: "Sent", included: "Included in a block", failed: "Failed" } as const;
const TONE = { sent: "c-2", included: "c-mint", failed: "c-coral" } as const;

export function TxList({ txs, explorerUrl }: { txs: TxRecord[]; explorerUrl: string | null }) {
  if (txs.length === 0) return null;
  return (
    <section className={`tp-panel ${styles.section}`} data-testid="tx-list" aria-label="Your wallet transactions">
      <h2 className="t-h3">Your wallet transactions</h2>
      {txs.map((t) => {
        const url = explorerTxUrl(explorerUrl, t.hash);
        return (
          <div key={t.id} className={styles.txRow} data-testid="tx-row" data-status={t.status}>
            <i className={`tp-seal ${SEAL[t.status]}`} role="img" aria-label={LABEL[t.status]} />
            <strong>{t.label}</strong>
            <span className={TONE[t.status]} data-testid="tx-status">{t.status}</span>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer" data-testid="tx-link">
                View on explorer
              </a>
            ) : null}
            {t.message ? <span className={TONE[t.status]}>{t.message}</span> : null}
          </div>
        );
      })}
    </section>
  );
}
