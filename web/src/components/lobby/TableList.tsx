import type { LobbyTableView } from "@telcoinpoker/shared";
import Link from "next/link";
import type { ReactNode } from "react";
import { EMPTY_VALUE, formatCount } from "../../lib/format";
import { avgPotText, botSeatsText, botSeatsToTake, botsJoinText, hasBots, hasSeatFor, isFull, isOpen, seatsTaken, shortAmount } from "../../lib/lobby/tables";
import { unitName } from "../../lib/unit";
import styles from "./Lobby.module.css";
import { TablePreview } from "./TablePreview";

export interface TableListProps {
  tables: LobbyTableView[];
  selected: LobbyTableView | null;
  onSelect: (id: number) => void;
  username: string | null;
}

const columns = (): string[] => ["Table", `Blinds (${unitName()})`, `Buy-in (${unitName()})`, "Seats", "Avg pot", "Hands, last hour"];

/** The tables: a row each on a wide screen, a card each on a phone with the selected table's preview inside its card. */
export function TableList({ tables, selected, onSelect, username }: TableListProps) {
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
        {tables.map((table) => {
          const on = table.id === selected?.id;
          const { handsPerHour } = table.stats;
          return (
            <li key={table.id} className={styles.row} data-selected={on} data-testid={`lobby-row-${table.id}`} onClick={() => onSelect(table.id)}>
              <span className={styles.name}>
                {tables.length > 1 ? (
                  <button type="button" className={styles.pick} aria-pressed={on} onClick={() => onSelect(table.id)}>
                    {table.name}
                  </button>
                ) : (
                  table.name
                )}
                <span className={styles.kind} data-testid="lobby-kind">
                  {hasBots(table) ? "Bots" : "Players only"}
                </span>
                {table.houseBots > 0 ? <span className={styles.bots}>{botsJoinText(table.houseBots)}</span> : null}
              </span>
              <Cell area="blinds" label={`Blinds (${unitName()})`} testId="lobby-blinds">
                {shortAmount(table.smallBlind)} / {shortAmount(table.bigBlind)}
              </Cell>
              <Cell area="buyin" label={`Buy-in (${unitName()})`} testId="lobby-buyin">
                {shortAmount(table.minBuyIn)} – {shortAmount(table.maxBuyIn)}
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
                {avgPotText(table.stats)}
              </Cell>
              <Cell area="hands" label="Hands, last hour" testId="lobby-hands-per-hour">
                {handsPerHour === null ? EMPTY_VALUE : formatCount(handsPerHour)}
              </Cell>
              <span className={styles.action}>
                <RowAction table={table} seated={hasSeatFor(table, username)} />
              </span>
              {on ? (
                <div className={styles.rowPreview}>
                  <TablePreview table={table} username={username} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Cell({ area, label, testId, children }: { area: string; label: string; testId: string; children: ReactNode }) {
  return (
    <span className={styles.cell} data-area={area} data-testid={testId}>
      <span className={`${styles.label} ${styles.cellLabel}`}>{label} </span>
      <span className={styles.value}>{children}</span>
    </span>
  );
}

function RowAction({ table, seated }: { table: LobbyTableView; seated: boolean }) {
  if (seated) {
    return (
      <Link href={`/table/${table.id}`} className={`${styles.btn} ${styles.sit}`} aria-label={`Return to your seat at ${table.name}`}>
        Return
      </Link>
    );
  }
  if (!isOpen(table)) return <span className={styles.off}>{table.status === "halted" ? "Halted" : "Stopped"}</span>;
  const botSeats = botSeatsToTake(table);
  if (isFull(table) && botSeats === 0) return <span className={styles.off}>Table full</span>;
  const sit = (
    <Link href={`/table/${table.id}`} className={`${styles.btn} ${styles.sit}`} aria-label={`Sit at ${table.name}`}>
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
