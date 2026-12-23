import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { EMPTY_VALUE } from "../../lib/format";
import { loadBalances, type Balances } from "../../lib/lobby/load";
import { stackAtTables } from "../../lib/lobby/tables";
import { usePolled } from "../../lib/lobby/usePolled";
import { balanceText, exactLabel } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import styles from "./Lobby.module.css";

/** Slower than the table list: these reads go to the chain's public endpoint. */
const BALANCES_MS = 15_000;

export interface MoneyPanelProps {
  owner: MyAccount["address"];
  username: string | null;
  tables: LobbyTableView[];
  /** The table list is from before the connection dropped, so the stack in it is not known to be current. */
  tablesLost: boolean;
  /** The cashier is a drawer of the table page. */
  cashierTable: number;
  /** Goes up when something is known to have moved the balances, so they are read again at once. */
  round?: number;
}

/** The player's three balances, each under its own name (UI-DESIGN 9.1). A balance that cannot be read is a dash, never an old number. */
export function MoneyPanel({ owner, username, tables, tablesLost, cashierTable, round = 0 }: MoneyPanelProps) {
  const { value, lost } = usePolled<Balances | null>(() => loadBalances(owner), { initial: null, intervalMs: BALANCES_MS, round });
  const known = lost ? null : value;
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
    </section>
  );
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
    </section>
  );
}

export function SignInPanel() {
  return (
    <section className={`${styles.panel} ${styles.money}`} aria-label="Sign in" data-testid="lobby-sign-in">
      <h2 className={styles.h3}>Sign in to play</h2>
      <p className={styles.sub}>You need a wallet and a username to take a seat. Signing in is one signature: no gas and no transaction.</p>
      <Link href="/login" className={styles.btn}>
        Sign in
      </Link>
    </section>
  );
}
