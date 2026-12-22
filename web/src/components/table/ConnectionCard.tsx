"use client";

import styles from "./Table.module.css";

/** After this many failed attempts in a row the card says the service is not answering and offers a button. The page keeps trying. */
const FAILED_AFTER = 5;

export type ConnectionPhase = "live" | "connecting" | "reconnecting" | "failed";

export function connectionPhase(input: { connected: boolean; attempts: number; hasState: boolean; configError: string | null }): ConnectionPhase {
  if (input.configError !== null) return "failed";
  if (input.connected) return "live";
  if (input.attempts >= FAILED_AFTER) return "failed";
  return input.hasState ? "reconnecting" : "connecting";
}

export interface ConnectionCardProps {
  phase: ConnectionPhase;
  /** The player has a seat, so there are chips in the table contract to speak of. */
  seated: boolean;
  configError: string | null;
  onRetry: () => void;
}

const CHIPS = "Your chips are in the table contract.";

/** Dims the felt and says what is happening while the page has no live connection. It never says a clock stops: the contract's clocks keep running. */
export function ConnectionCard({ phase, seated, configError, onRetry }: ConnectionCardProps) {
  if (phase === "live") return null;
  const title = phase === "connecting" ? "Connecting to the table." : phase === "reconnecting" ? "Reconnecting." : (configError ?? "The table service is not answering.");
  return (
    <div className={styles.connectionCover}>
      <div className={`tp-panel-raised ${styles.connectionCard}`} role="status" data-testid="connection-card" data-phase={phase}>
        <p>
          {title}
          {seated ? ` ${CHIPS}` : ""}
        </p>
        {phase === "connecting" ? null : (
          <p className="t-small c-2">
            {phase === "failed" ? "This page keeps trying by itself. " : ""}
            {seated ? "Turn clocks keep running. You can still leave from your wallet." : ""}
          </p>
        )}
        {phase === "failed" ? (
          <button type="button" className="tp-btn small primary" onClick={onRetry} data-testid="connection-retry">
            Try again
          </button>
        ) : null}
      </div>
    </div>
  );
}
