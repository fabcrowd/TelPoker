"use client";

import { ADIRI_PRESET_ENV, type LobbyTableView, type MyAccount } from "@telcoinpoker/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadBalances, loadTables, type Balances } from "../../lib/lobby/load";
import { filterTables, heldSeatNeedsChips, livePlayersFirst, mySeat, quickSeat, summary, type LobbyFilter, type TableKind } from "../../lib/lobby/tables";
import { usePolled } from "../../lib/lobby/usePolled";
import { reach } from "../../lib/table/funds";
import { unitName } from "../../lib/unit";
import { closedToNew, lobbyListed, noGameAt } from "../../lib/events/model";
import { NextGames } from "../events/LobbyEvents";
import { useServerNow } from "../events/useServerNow";
import { HelpLinks } from "../faq/HelpLinks";
import { Landing } from "../landing/Landing";
import { GetStartedPlace, useStepsPlace } from "../onboarding/GetChipsRow";
import { onboardingNetwork, OnboardingScope } from "../onboarding/OnboardingScope";
import { ZapIcon } from "./icons";
import styles from "./Lobby.module.css";
import { CashierPanel, MoneyPanel } from "./MoneyPanel";
import { TableList } from "./TableList";
import { TablePreview } from "./TablePreview";

const REFRESH_MS = 5_000;
/** Slower than the table list: these reads go to the chain's public endpoint. */
const BALANCES_MS = 15_000;
const ADIRI_CHAIN_ID = Number(ADIRI_PRESET_ENV.TELCOIN_CHAIN_ID);
const NO_FILTER: LobbyFilter = { hideFull: false, search: "", kind: "all" };
const KINDS: readonly [TableKind, string][] = [
  ["all", "All tables"],
  ["bots", "With bots"],
  ["people", "Players only"],
];
/** Only for a page that never saw a table listed: the cashier needs some table page to open on. */
const FALLBACK_TABLE = 1;

export interface LobbyProps {
  /** Null when the server could not load the list. */
  initialTables: LobbyTableView[] | null;
  me: MyAccount | null;
  /** The chain the tables play on, or null when it is not known. */
  chainId: number | null;
  /** 2 when something above the lobby holds the page's h1. */
  titleLevel?: 1 | 2;
  /** The landing's hero above the lobby, where "Take a seat" does what Quick seat does for a signed-in player. */
  showLanding?: boolean;
}

/** The cash-games page: only what the server's tables really are, refreshed while the tab is visible. */
export function Lobby({ initialTables, me, chainId, titleLevel = 1, showLanding = false }: LobbyProps) {
  const Title = titleLevel === 1 ? "h1" : "h2";
  const { value: tables, lost } = usePolled<LobbyTableView[] | null>(loadTables, { initial: initialTables, intervalMs: REFRESH_MS });
  const [filter, setFilter] = useState(NO_FILTER);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const router = useRouter();
  const askedServer = useRef(false);
  useEffect(() => {
    if (askedServer.current || initialTables !== null || tables === null) return;
    askedServer.current = true;
    // The server could not say who is signed in or which chain the tables run on; now it can.
    router.refresh();
  }, [initialTables, tables, router]);

  const top = useRef<HTMLDivElement>(null);
  const showList = useCallback((): void => {
    top.current?.scrollIntoView?.();
    top.current?.focus({ preventScroll: true });
  }, []);
  // The router scrolls to /#tables and leaves the focus behind: on arriving, and on a press of such a link while here.
  useEffect(() => {
    if (window.location.hash === "#tables") showList();
    const onClick = (event: MouseEvent): void => {
      if ((event.target as Element).closest?.('a[href="/#tables"]')) setTimeout(showList, 0);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [showList]);
  // Whoever signs in on this page came for a table: the list is where they end. Not for the server's late answer above.
  const wasSignedOut = useRef(me === null);
  useEffect(() => {
    const signedInHere = wasSignedOut.current && me !== null && !askedServer.current;
    wasSignedOut.current = me === null;
    if (signedInHere) showList();
  }, [me, showList]);

  const [moneyRound, setMoneyRound] = useState(0);
  const rereadMoney = (): void => setMoneyRound((n) => n + 1);
  const now = useServerNow((tables ?? []).some((t) => t.event != null));
  const username = me?.profile?.username ?? null;
  const all = (tables ?? []).filter((t) => lobbyListed(t, now));
  // A table that takes no new players is no place to send one.
  const joinable = (list: LobbyTableView[]): LobbyTableView[] => list.filter((t) => !(closedToNew(t.event, now) || noGameAt(t, now)) || mySeat(t, username) !== null);
  // A lobby balance outlives the list, so the cashier keeps leading to a table that was really there.
  const lastListed = useRef(FALLBACK_TABLE);
  lastListed.current = all[0]?.id ?? lastListed.current;
  const canFilter = all.length > 1;
  const visible = livePlayersFirst(canFilter ? filterTables(all, filter, username) : all);
  const selected = visible.find((t) => t.id === selectedId) ?? visible[0] ?? null;
  const owner = me?.address ?? null;
  // Who closed the row of their claim in this visit.
  const [closedBy, setClosedBy] = useState<string | null>(null);
  const rowClosed = owner !== null && closedBy === owner;
  const closeRow = (): void => {
    setClosedBy(owner);
    // The button goes with the row: the focus goes to the lobby, where the reading started.
    top.current?.focus({ preventScroll: true });
  };
  const money = useMoney(owner, all.length > 0, moneyRound);
  const reachWei = money.balances === null ? null : reach(money.balances);
  const quick = quickSeat(joinable(visible), username, reachWei);
  const affordable = quickSeat(joinable(all), username, reachWei);
  // There is a seat, but none this player can pay for: the steps say where chips come from. They exist on Adiri only, and not for a seated player.
  const seated = all.some((t) => mySeat(t, username) !== null);
  // A held seat is passed over by quickSeat, so it is asked about on its own.
  const noSeatInReach = affordable === null && quickSeat(joinable(all), username) !== null;
  const needsChips = !seated && chainId === ADIRI_CHAIN_ID && (noSeatInReach || heldSeatNeedsChips(all, username, reachWei));

  return (
    <OnboardingScope chainId={chainId} me={me} tables={all} onClaimed={rereadMoney}>
      {showLanding ? <Landing seatHref={me !== null && quick ? `/table/${quick.id}` : undefined} /> : null}
      {/* "Tables" and every way back to them lead here: /#tables. */}
      <div className={styles.lobby} id="tables" tabIndex={-1} ref={top}>
        <header className={styles.top}>
          <div>
            <Title className={styles.title}>Cash games</Title>
          </div>
          {all.length > 0 ? (
            <div className={styles.topSide}>
              <p className={styles.summary} data-testid="lobby-summary">
                {summary(all)}
              </p>
              {quick ? (
                <Link href={`/table/${quick.id}`} className={styles.btn} data-testid="lobby-quick-seat">
                  <ZapIcon />
                  Quick seat
                </Link>
              ) : needsChips ? (
                <GetChipsLink signedIn={me !== null} rowClosed={rowClosed} table={selected?.id ?? FALLBACK_TABLE} />
              ) : null}
            </div>
          ) : null}
        </header>

        <div role="status" className={styles.connection} data-testid="lobby-connection">
          {lost ? `Connection lost, retrying.${all.length > 0 ? " What you see here is from before that." : ""}` : null}
        </div>

        <div className={styles.layout} data-testid="lobby-content" data-stale={lost}>
          <div className={styles.main}>
            {/* The steps come first: a newcomer needs them before any way to sort the list. */}
            <GetStartedPlace chainId={chainId} me={me} tables={all} pickHref={affordable === null ? "#table-list" : `/table/${affordable.id}`} closed={rowClosed} onClose={closeRow} />
            <NextGames tables={all} nowMs={now} />
            {canFilter ? <Filters filter={filter} onChange={setFilter} /> : null}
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
              <div id="table-list">
                <TableList tables={visible} listed={all} selected={selected} picked={selected !== null && selected.id === selectedId} onSelect={setSelectedId} username={username} quickId={quick?.id ?? null} nowMs={now} />
              </div>
            )}
          </div>

          <aside className={styles.aside}>
            {selected ? (
              <div className={styles.asidePreview} data-testid="lobby-preview">
                <TablePreview table={selected} username={username} />
              </div>
            ) : null}
            {me === null ? null : selected ? (
              <MoneyPanel balances={money.balances} lost={money.lost} username={username} tables={all} tablesLost={lost} cashierTable={selected.id} />
            ) : all.length === 0 ? (
              <CashierPanel table={lastListed.current} />
            ) : null}
          </aside>
        </div>
        {onboardingNetwork(chainId) === null ? null : <HelpLinks />}
      </div>
    </OnboardingScope>
  );
}

/** To where the free chips are: the steps or their one row on this page, else the cashier of a table. */
function GetChipsLink({ signedIn, rowClosed, table }: { signedIn: boolean; rowClosed: boolean; table: number }) {
  const place = useStepsPlace(signedIn, rowClosed);
  return (
    <a href={place === "none" ? `/table/${table}` : "#get-started"} className={styles.btn} data-testid="lobby-get-chips">
      Get {unitName()} to play
    </a>
  );
}

interface Money {
  balances: Balances | null;
  lost: boolean;
}

/** The player's balances, for the money panel and for Quick seat. A balance that cannot be read, or that is another account's, is null. */
function useMoney(owner: MyAccount["address"] | null, enabled: boolean, round: number): Money {
  const load = async (): Promise<{ owner: string; balances: Balances } | null> => (owner === null ? null : { owner, balances: await loadBalances(owner) });
  // Another account is another question: it is asked at once.
  const asked = useRef({ owner, count: 0 });
  if (asked.current.owner !== owner) asked.current = { owner, count: asked.current.count + 1 };
  const { value, lost } = usePolled(load, { initial: null, intervalMs: BALANCES_MS, enabled: enabled && owner !== null, round: round + asked.current.count });
  return { balances: lost || value === null || value.owner !== owner ? null : value.balances, lost };
}

function Filters({ filter, onChange }: { filter: LobbyFilter; onChange: (next: LobbyFilter) => void }) {
  return (
    <section className={styles.filters} aria-label="Filters" data-testid="lobby-filters">
      <label className={styles.switch}>
        <input type="checkbox" checked={filter.hideFull} onChange={(e) => onChange({ ...filter, hideFull: e.target.checked })} />
        <span className={styles.track} aria-hidden="true" />
        Hide full
      </label>
      <div className={styles.kinds} role="radiogroup" aria-label="Kind of table">
        {KINDS.map(([kind, text]) => (
          <label key={kind} className={styles.choice}>
            <input type="radio" name="table-kind" checked={(filter.kind ?? "all") === kind} onChange={() => onChange({ ...filter, kind })} />
            <span>{text}</span>
          </label>
        ))}
      </div>
      <label className={styles.search}>
        <span className={styles.label}>Search</span>
        <input type="search" placeholder="Table name" value={filter.search} onChange={(e) => onChange({ ...filter, search: e.target.value })} />
      </label>
    </section>
  );
}
