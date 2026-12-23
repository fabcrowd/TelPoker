"use client";

import type { LobbyTableView, MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { loadTables } from "../../lib/lobby/load";
import { filterTables, quickSeat, summary, type LobbyFilter } from "../../lib/lobby/tables";
import { usePolled } from "../../lib/lobby/usePolled";
import { Faq } from "../faq/Faq";
import { GetStarted } from "../onboarding/GetStarted";
import { OnboardingScope } from "../onboarding/OnboardingScope";
import { HowASeatWorks } from "./HowASeatWorks";
import { ZapIcon } from "./icons";
import styles from "./Lobby.module.css";
import { CashierPanel, MoneyPanel, SignInPanel } from "./MoneyPanel";
import { TableList } from "./TableList";
import { TablePreview } from "./TablePreview";

const REFRESH_MS = 5_000;
const NO_FILTER: LobbyFilter = { hideFull: false, search: "" };
/** Only for a page that never saw a table listed: the cashier needs some table page to open on. */
const FALLBACK_TABLE = 1;

export interface LobbyProps {
  /** Null when the server could not load the list. */
  initialTables: LobbyTableView[] | null;
  me: MyAccount | null;
  /** The chain the tables play on, or null when it is not known. */
  networkName: string | null;
  chainId: number | null;
  /** 2 when something above the lobby holds the page's h1. */
  titleLevel?: 1 | 2;
  /** The chat room, under the tables. */
  chat?: ReactNode;
}

/** The cash-games page: only what the server's tables really are, refreshed while the tab is visible. */
export function Lobby({ initialTables, me, networkName, chainId, titleLevel = 1, chat = null }: LobbyProps) {
  const Title = titleLevel === 1 ? "h1" : "h2";
  const { value: tables, lost } = usePolled<LobbyTableView[] | null>(loadTables, { initial: initialTables, intervalMs: REFRESH_MS });
  const [filter, setFilter] = useState(NO_FILTER);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [moneyRound, setMoneyRound] = useState(0);
  const rereadMoney = (): void => setMoneyRound((n) => n + 1);
  const all = tables ?? [];
  // A lobby balance outlives the list, so the cashier keeps leading to a table that was really there.
  const lastListed = useRef(FALLBACK_TABLE);
  lastListed.current = all[0]?.id ?? lastListed.current;
  const canFilter = all.length > 1;
  const visible = canFilter ? filterTables(all, filter) : all;
  const selected = visible.find((t) => t.id === selectedId) ?? visible[0] ?? null;
  const username = me?.profile?.username ?? null;
  const quick = quickSeat(visible, username);

  return (
    <OnboardingScope chainId={chainId} me={me} tables={all} onClaimed={rereadMoney}>
      <div className={styles.lobby}>
        <header className={styles.top}>
          <div>
            <Title className={styles.title}>Cash games</Title>
            <p className={styles.sub}>
              No-limit hold&apos;em{networkName === null ? "" : ` on ${networkName}`}. Average pot and the hand count cover the last hour and show a dash under ten settled hands.
            </p>
          </div>
          {all.length > 0 ? (
            <div className={styles.topSide}>
              <p className={styles.summary} data-testid="lobby-summary">
                {summary(all)}
              </p>
              {quick ? (
                <Link href={`/table/${quick.id}`} className={`${styles.btn} ${styles.primary}`} data-testid="lobby-quick-seat">
                  <ZapIcon />
                  Quick seat
                </Link>
              ) : null}
            </div>
          ) : null}
        </header>

        <div role="status" className={styles.connection} data-testid="lobby-connection">
          {lost ? `Connection lost, retrying.${all.length > 0 ? " What you see here is from before that." : ""}` : null}
        </div>

        {canFilter ? <Filters filter={filter} onChange={setFilter} /> : null}

        <div className={styles.layout} data-testid="lobby-content" data-stale={lost}>
          <div className={styles.main} id="tables">
            <GetStarted chainId={chainId} me={me} tables={all} pickHref="#tables" signInHere />
            {tables === null ? (
              <section className={`${styles.panel} ${styles.message}`} data-testid="lobby-unknown">
                <h2 className={styles.h2}>The table list has not loaded</h2>
                <p>This page keeps asking the server and shows the tables as soon as it answers.</p>
              </section>
            ) : all.length === 0 ? (
              <section className={`${styles.panel} ${styles.message}`} data-testid="lobby-empty">
                <h2 className={styles.h2}>No tables are open right now</h2>
                <p>A table shows up here by itself when one opens. Until then you can look at how the players are doing.</p>
                <Link href="/leaderboard" className={styles.btn}>
                  See the leaderboard
                </Link>
              </section>
            ) : visible.length === 0 ? (
              <section className={`${styles.panel} ${styles.message}`} data-testid="lobby-no-match">
                <h2 className={styles.h2}>No table matches</h2>
                <button type="button" className={styles.btn} onClick={() => setFilter(NO_FILTER)}>
                  Clear filters
                </button>
              </section>
            ) : (
              <TableList tables={visible} selected={selected} onSelect={setSelectedId} username={username} />
            )}
            {chat}
          </div>

          <aside className={styles.aside}>
            {selected ? (
              <div className={styles.asidePreview} data-testid="lobby-preview">
                <TablePreview table={selected} username={username} />
              </div>
            ) : null}
            {me === null ? (
              <SignInPanel />
            ) : selected ? (
              <MoneyPanel key={me.address} owner={me.address} username={username} tables={all} tablesLost={lost} cashierTable={selected.id} round={moneyRound} />
            ) : all.length === 0 ? (
              <CashierPanel table={lastListed.current} />
            ) : null}
          </aside>

          <HowASeatWorks />
        </div>
        <Faq chainId={chainId} me={me} tables={all} />
      </div>
    </OnboardingScope>
  );
}

function Filters({ filter, onChange }: { filter: LobbyFilter; onChange: (next: LobbyFilter) => void }) {
  return (
    <section className={styles.filters} aria-label="Filters" data-testid="lobby-filters">
      <label className={styles.switch}>
        <input type="checkbox" checked={filter.hideFull} onChange={(e) => onChange({ ...filter, hideFull: e.target.checked })} />
        <span className={styles.track} aria-hidden="true" />
        Hide full
      </label>
      <label className={styles.search}>
        <span className={styles.label}>Search</span>
        <input type="search" placeholder="Table name" value={filter.search} onChange={(e) => onChange({ ...filter, search: e.target.value })} />
      </label>
    </section>
  );
}
