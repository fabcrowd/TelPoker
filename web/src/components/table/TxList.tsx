import { useCallback, useEffect, useRef, useState } from "react";
import type { ChainContext } from "../../lib/table/chain";
import { handTxs, type HandTx } from "../../lib/table/explorer";
import type { TxRecord } from "../../lib/table/tx";
import { explorerTxUrl } from "../../lib/table/tx";
import styles from "./Table.module.css";

const PAST_HANDS_KEPT = 10;
const HAND_DIGITS_SHOWN = 6;
/** The waits before a past hand is read again while its settlement is missing; after the last one it is kept as it is. */
const REREAD_PAUSES_MS = [2_000, 4_000, 8_000, 16_000];

export interface HandLinksProps {
  chain: ChainContext | null;
  table: number;
  explorerUrl: string | null;
  /** The hand being played, or null. */
  liveHandId: string | null;
  /** Changes with each step of the hand being played, so its transactions are read again. */
  liveKey: string;
  /** The hand whose result the page shows: it joins the past hands. */
  resultHandId: string | null;
  /** The list is in sight: the chain's public endpoint is asked only then. */
  active: boolean;
}

function ChainLink({ url, name, children }: { url: string; name: string; children: string }) {
  return (
    <a className={styles.handLink} href={url} target="_blank" rel="noopener noreferrer" aria-label={name}>
      {children}
    </a>
  );
}

/** The running hand's transactions, and the hands that finished while this page was open, each with its link to the chain explorer. */
export function HandLinks({ chain, table, explorerUrl, liveHandId, liveKey, resultHandId, active }: HandLinksProps) {
  const [seen, setSeen] = useState<string[]>([]);
  const [read, setRead] = useState<Record<string, HandTx[]>>({});
  const readRef = useRef(read);
  readRef.current = read;
  // Kept while rendering, so the newest result is in the list at once.
  if (resultHandId !== null && !seen.includes(resultHandId)) setSeen([resultHandId, ...seen].slice(0, PAST_HANDS_KEPT));
  const live = liveHandId !== null && !seen.includes(liveHandId) ? liveHandId : null;

  /** Reads one hand and keeps what it found. */
  const readHand = useCallback((ctx: ChainContext, id: string): Promise<void> => {
    // A slower, older answer never takes back what a newer one found.
    const keep = (txs: HandTx[]): void => setRead((was) => ((was[id]?.length ?? 0) > txs.length ? was : { ...was, [id]: txs }));
    return Promise.resolve()
      .then(() => handTxs(ctx, table, BigInt(id)))
      .then(keep, () => keep([]));
  }, [table]);

  useEffect(() => {
    if (!active || chain === null || explorerUrl === null || live === null) return;
    void readHand(chain, live);
  }, [active, chain, explorerUrl, readHand, live, liveKey]);

  // Past hands, one read at a time. A settled hand is final; the others get a few more tries.
  const tries = useRef<Record<string, { count: number; due: number }>>({});
  const reading = useRef(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!active || chain === null || explorerUrl === null || reading.current) return;
    const open = seen.filter((id) => !readRef.current[id]?.some((t) => t.settles) && (tries.current[id]?.count ?? 0) <= REREAD_PAUSES_MS.length);
    if (open.length === 0) return;
    const now = Date.now();
    const id = open.find((hand) => (tries.current[hand]?.due ?? 0) <= now);
    if (id === undefined) {
      const timer = setTimeout(() => setRound((n) => n + 1), Math.min(...open.map((hand) => tries.current[hand]!.due)) - now);
      return () => clearTimeout(timer);
    }
    reading.current = true;
    const count = (tries.current[id]?.count ?? 0) + 1;
    void readHand(chain, id).then(() => {
      reading.current = false;
      tries.current[id] = { count, due: Date.now() + (REREAD_PAUSES_MS[count - 1] ?? 0) };
      setRound((n) => n + 1);
    });
  }, [active, chain, explorerUrl, readHand, seen, round]);

  if (explorerUrl === null || (live === null && seen.length === 0)) return null;
  const number = (id: string): string => `Hand #${id.slice(-HAND_DIGITS_SHOWN)}`;
  const link = (tx: HandTx, id: string, words: string = tx.label) => (
    <ChainLink url={explorerTxUrl(explorerUrl, tx.hash)!} name={`${words}, hand ${id}`}>
      {words}
    </ChainLink>
  );
  return (
    <section className={`tp-panel ${styles.section}`} data-testid="hand-links" aria-label="Hands on the chain">
      {live !== null && (read[live]?.length ?? 0) > 0 ? (
        <div data-testid="live-hand-txs">
          <h2 className="t-h3">This hand, {number(live)}</h2>
          <ul className={styles.handTxs}>
            {read[live]!.map((tx) => (
              <li key={tx.hash}>{link(tx, live)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {seen.length > 0 ? <h2 className="t-h3">Past hands</h2> : null}
      {seen.map((id) => {
        const txs = read[id];
        const settle = txs?.find((t) => t.settles);
        const others = txs?.filter((t) => !t.settles) ?? [];
        return (
          <div key={id} className={styles.txRow} data-testid="past-hand">
            <strong title={`Hand ${id}`}>{number(id)}</strong>
            {settle ? link(settle, id, "View on explorer") : null}
            {txs && txs.length === 0 ? <span className="c-3">No transaction of this hand could be read.</span> : null}
            {others.length > 0 ? (
              <details className={styles.handMore} data-testid="hand-txs">
                <summary>Other transactions</summary>
                <ul className={styles.handTxs}>
                  {others.map((tx) => (
                    <li key={tx.hash}>{link(tx, id)}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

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
