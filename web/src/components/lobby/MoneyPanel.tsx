import { ADIRI_PRESET_ENV, type LobbyTableView } from "@telcoinpoker/shared";
import Link from "next/link";
import { EMPTY_VALUE } from "../../lib/format";
import type { Balances } from "../../lib/lobby/load";
import { stackAtTables } from "../../lib/lobby/tables";
import { balanceText, exactLabel } from "../../lib/table/amounts";
import { showsChips, unitName } from "../../lib/unit";
import { useSharedOnboarding } from "../onboarding/OnboardingScope";
import styles from "./Lobby.module.css";

export interface MoneyPanelProps {
  /** Null when they are not known, `lost` when that is because the last read failed. */
  balances: Balances | null;
  lost: boolean;
  username: string | null;
  tables: LobbyTableView[];
  /** The table list is from before the connection dropped, so the stack in it is not known to be current. */
  tablesLost: boolean;
  /** The cashier is a drawer of the table page. */
  cashierTable: number;
}

/** The player's three balances, each under its own name (UI-DESIGN 9.1). A balance that cannot be read is a dash, never an old number. */
export function MoneyPanel({ balances: known, lost, username, tables, tablesLost, cashierTable }: MoneyPanelProps) {
  return (
    <section className={`${styles.panel} ${styles.money}`} aria-label="Your money" data-testid="lobby-money">
      <div className={styles.previewHead}>
        <h2 className={styles.h3}>Your money</h2>
        <Link href={`/table/${cashierTable}`} className={styles.link}>
          Open the cashier
        </Link>
      </div>
      <dl className={styles.balances}>
        <Balance name="Lobby balance" wei={known?.lobby ?? null} testId="money-lobby" />
        <Balance name="At tables" wei={tablesLost ? null : stackAtTables(tables, username)} testId="money-tables" />
        <Balance name="Wallet" wei={known?.wallet ?? null} testId="money-wallet" />
      </dl>
      <p className={styles.sub}>Chips you bet in a hand are not counted at tables until that hand ends.</p>
      <p role="status" className={styles.sub}>
        {lost ? "The lobby and wallet balances cannot be read from the chain right now. Trying again." : null}
      </p>
      <DirectLine />
      <NetworkLine />
    </section>
  );
}

/** Only where the server can pay a claim into the lobby balance, and only to someone who has not claimed. */
function DirectLine() {
  const faucet = useSharedOnboarding()?.onboarding.faucet;
  const open = faucet?.direct !== undefined && faucet.available && !faucet.failed && faucet.claim === null;
  return open ? <p className={styles.sub}>Free chips: sign one message in your wallet, with no fee.</p> : null;
}

function Balance({ name, wei, testId }: { name: string; wei: bigint | null; testId: string }) {
  return (
    <div data-testid={testId}>
      <dt>{name}</dt>
      <dd title={wei === null ? undefined : exactLabel(wei)}>{wei === null ? EMPTY_VALUE : `${balanceText(wei)} ${unitName()}`}</dd>
    </div>
  );
}

/** The way to the cashier while no table is listed: a lobby balance outlives the table it was meant for. */
export function CashierPanel({ table }: { table: number }) {
  return (
    <section className={`${styles.panel} ${styles.money}`} aria-label="Your money" data-testid="lobby-cashier">
      <h2 className={styles.h3}>Your money</h2>
      <p className={styles.sub}>Your lobby balance stays yours while no table is open. You can see it and withdraw it in the cashier.</p>
      <Link href={`/table/${table}`} className={styles.btn}>
        Open the cashier
      </Link>
      <NetworkLine />
    </section>
  );
}

/** Where deposits and withdrawals work. Chips are shown on the test network only, so without them nothing is claimed. */
function NetworkLine() {
  return showsChips() ? <p className={styles.sub}>{`Works on the ${ADIRI_PRESET_ENV.TELCOIN_CHAIN_NAME} only. Your wallet is asked to switch if it is on another network.`}</p> : null;
}

export function SignInPanel() {
  return (
    <section className={`${styles.panel} ${styles.money}`} aria-label="Sign in" data-testid="lobby-sign-in">
      <h2 className={styles.h3}>Sign in to play</h2>
      <p className={styles.sub}>Taking a seat needs a sign-in and a username.</p>
      <Link href="/login" className={styles.btn}>
        Sign in
      </Link>
    </section>
  );
}
