import type { LobbyTableView } from "@telcoinpoker/shared";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { EMPTY_VALUE, formatCount } from "../../lib/format";
import { avgPotText, botSeatsText, botSeatsToTake, botsJoinText, hasBots, hasLivePlayers, hasSeatFor, isFull, isOpen, seatsTaken, shortAmount, stakeTier, type StakeTier } from "../../lib/lobby/tables";
import { stepsShown } from "../../lib/onboarding/steps";
import { unitName } from "../../lib/unit";
import { closedToNew, noGameAt } from "../../lib/events/model";
import { TileEvent } from "../events/LobbyEvents";
import { useSharedOnboarding } from "../onboarding/OnboardingScope";
import { ChipsIcon } from "./icons";
import styles from "./Lobby.module.css";
import { TablePreview } from "./TablePreview";

export interface TableListProps {
  tables: LobbyTableView[];
  /** Every listed table, filtered out or not: stakes are ranked among them. */
  listed: readonly LobbyTableView[];
  selected: LobbyTableView | null;
  /** The visitor chose the selected table. A phone shows the preview only then: its tiles stay short. */
  picked: boolean;
  onSelect: (id: number) => void;
  username: string | null;
  /** The table Quick seat leads to, or null when there is none. */
  quickId: number | null;
  /** The server's time, for scheduled games; null until it ticks. */
  nowMs?: number | null;
}

const columns = (): string[] => ["Table", `Blinds (${unitName()})`, `Buy-in (${unitName()})`, "Seats", "Avg pot", "Hands, last hour"];

/** Why a statistic is a dash. In view at every width: a touch screen has no hover, and a phone has no column heads. */
const DASH_REASON = "A dash means fewer than ten settled hands in the last hour.";

const STAKES: Record<StakeTier, string> = { 1: "Low stakes", 2: "Middle stakes", 3: "High stakes" };

/** The tables: a row each on a wide screen, tiles in two columns on a phone with the picked table's preview under its pair of tiles. */
export function TableList({ tables, listed, selected, picked, onSelect, username, quickId, nowMs = null }: TableListProps) {
  const reasonId = useId();
  const dashed = tables.some(({ stats }) => stats.avgPotBb === null || stats.handsPerHour === null);
  const shared = useSharedOnboarding();
  const startId = shared !== null && stepsShown(shared.onboarding) ? quickId : null;
  const dash = (
    <span role="img" aria-label="not enough hands yet" aria-describedby={reasonId}>
      {EMPTY_VALUE}
    </span>
  );
  return (
    <section className={`${styles.panel} ${styles.list}`} aria-label="Cash game tables">
      <div className={styles.head} aria-hidden="true">
        {columns().map((name) => (
          <span key={name} className={styles.label}>
            {name}
          </span>
        ))}
      </div>
      <ul className={styles.rows}>
        {tables.flatMap((table, at) => {
          const on = table.id === selected?.id;
          const { handsPerHour, avgPotBb } = table.stats;
          const tier = stakeTier(listed, table);
          const row = (
            <li key={table.id} className={styles.row} data-selected={on} data-live={hasLivePlayers(table)} data-testid={`lobby-row-${table.id}`} onClick={() => onSelect(table.id)}>
              <span className={styles.name}>
                {/* A lone table has it too: on a phone it is the only way to its preview for a keyboard or a screen reader. */}
                <button type="button" className={tables.length > 1 ? styles.pick : `${styles.pick} ${styles.lone}`} aria-pressed={on} onClick={() => onSelect(table.id)}>
                  {table.name}
                </button>
                <span className={styles.tags}>
                  <span className={styles.kind} data-testid="lobby-kind">
                    {hasBots(table) ? "Bots" : "Players only"}
                  </span>
                  {table.id === startId ? <span className={`${styles.kind} ${styles.start}`}>Start here</span> : null}
                </span>
                {table.houseBots > 0 ? <span className={styles.bots}>{botsJoinText(table.houseBots)}</span> : null}
                <TileEvent event={table.event} nowMs={nowMs} />
              </span>
              <Cell area="blinds" label="Blinds" unit={unitName()} testId="lobby-blinds">
                {tier === null ? null : (
                  <span className={styles.stakes} role="img" aria-label={STAKES[tier]} title={STAKES[tier]}>
                    <ChipsIcon count={tier} />
                  </span>
                )}
                {shortAmount(table.smallBlind)} / {shortAmount(table.bigBlind)}
              </Cell>
              <Cell area="buyin" label="Buy-in" unit={unitName()} testId="lobby-buyin">
                {/* A tournament has one buy-in, the starting stack (tournamentStartStack: the table's smallest). */}
                {table.event?.kind === "tournament" ? shortAmount(table.minBuyIn) : `${shortAmount(table.minBuyIn)} – ${shortAmount(table.maxBuyIn)}`}
              </Cell>
              <Cell area="seats" label="Seats" testId="lobby-seats">
                <span className={styles.marks} aria-hidden="true">
                  {Array.from({ length: table.maxSeats }, (_, i) => (
                    <i key={i} data-taken={i < seatsTaken(table)} />
                  ))}
                </span>
                {seatsTaken(table)}/{table.maxSeats}
              </Cell>
              <Cell area="pot" label="Avg pot" testId="lobby-avg-pot">
                {avgPotBb === null ? dash : avgPotText(table.stats)}
              </Cell>
              <Cell area="hands" label="Hands, last hour" testId="lobby-hands-per-hour">
                {handsPerHour === null ? dash : formatCount(handsPerHour)}
              </Cell>
              <span className={styles.action}>
                <RowAction table={table} seated={hasSeatFor(table, username)} closed={closedToNew(table.event, nowMs) || noGameAt(table, nowMs)} />
                {/* Nothing to watch at a table that is not up; a seated player's Return leads to the same page. */}
                {isOpen(table) && table.status !== "starting" && !hasSeatFor(table, username) ? (
                  <Link href={`/table/${table.id}`} className={`${styles.btn} ${styles.watch}`} aria-label={`Watch ${table.name}`}>
                    Watch
                  </Link>
                ) : null}
              </span>
            </li>
          );
          // The preview follows the second tile of the pair, or the last tile when it stands alone.
          const shownAt = tables.findIndex(({ id }) => id === selected?.id);
          if (!picked || shownAt < 0 || at !== Math.min(shownAt | 1, tables.length - 1) || selected === null) return [row];
          return [
            row,
            <li key="preview" className={styles.rowPreview}>
              <TablePreview table={selected} username={username} />
            </li>,
          ];
        })}
      </ul>
      {dashed ? (
        <p id={reasonId} className={styles.dashReason}>
          {DASH_REASON}
        </p>
      ) : null}
    </section>
  );
}

function Cell({ area, label, unit, testId, children }: { area: string; label: string; unit?: string; testId: string; children: ReactNode }) {
  return (
    <span className={styles.cell} data-area={area} data-testid={testId}>
      <span className={`${styles.label} ${styles.cellLabel}`}>
        {label}
        {/* A phone tile is too narrow to show the unit; a screen reader still hears it. */}
        {unit === undefined ? null : <span className={styles.unit}> ({unit})</span>}{" "}
      </span>
      <span className={styles.value}>{children}</span>
    </span>
  );
}

function RowAction({ table, seated, closed }: { table: LobbyTableView; seated: boolean; closed: boolean }) {
  if (seated) {
    return (
      <Link href={`/table/${table.id}`} className={styles.btn} aria-label={`Return to your seat at ${table.name}`}>
        Return
      </Link>
    );
  }
  if (!isOpen(table)) return <span className={styles.off}>{table.status === "halted" ? "Halted" : "Stopped"}</span>;
  // The tile's own line says why and until when.
  if (closed) return <span className={styles.off}>No new players</span>;
  const botSeats = botSeatsToTake(table);
  if (isFull(table) && botSeats === 0) return <span className={styles.off}>Table full</span>;
  const sit = (
    <Link href={`/table/${table.id}`} className={styles.btn} aria-label={`Sit at ${table.name}`}>
      Sit
    </Link>
  );
  if (botSeats === 0) return sit;
  return (
    <span className={styles.takeable}>
      <span>{botSeatsText(botSeats)}</span>
      {sit}
    </span>
  );
}
