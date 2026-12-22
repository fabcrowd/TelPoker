import { ADIRI_FAUCET_URL, ADIRI_PRESET_ENV } from "@telcoinpoker/shared";
import styles from "./NewHere.module.css";

export interface NewHereProps {
  /** The tables' chain, or null while it is not known. */
  chainId: number | null;
  /** Open for a visitor; a signed-in player finds it closed and can still open it. */
  open: boolean;
}

/** The way from no wallet to a seat. Its middle step is the test network's faucet, so it is not shown for another chain. */
export function NewHere({ chainId, open }: NewHereProps) {
  if (chainId !== null && String(chainId) !== ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID) return null;
  return (
    <details className={styles.box} open={open} data-testid="new-here">
      <summary className={styles.title}>New here?</summary>
      <ol className={styles.steps}>
        <li>
          <strong>Install a wallet and sign in.</strong> MetaMask or the Telcoin wallet works. Signing in is one signature. Then you pick a username.
        </li>
        <li>
          <strong>Get test TEL.</strong> Ask for it at{" "}
          <a href={ADIRI_FAUCET_URL} target="_blank" rel="noreferrer">
            the Adiri faucet
          </a>
          . It has no value and is only for play.
        </li>
        <li>
          <strong>Add TEL and sit down.</strong> Open a table, add TEL in its cashier and pick a free seat.
        </li>
      </ol>
    </details>
  );
}
