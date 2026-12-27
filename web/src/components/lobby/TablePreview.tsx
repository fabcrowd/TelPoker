import type { LobbyTableView } from "@telcoinpoker/shared";
import Link from "next/link";
import { feltAmount, isOpen, seatSpot, shortAmount } from "../../lib/lobby/tables";
import { exactLabel } from "../../lib/table/amounts";
import { unitName } from "../../lib/unit";
import { feeText } from "../../lib/table/fee";
import { CountryFlag } from "../CountryFlag";
import { Portrait } from "../table/Portrait";
import { BotTag } from "../BotTag";
import styles from "./Lobby.module.css";

/** More seats than this need the narrow seat blocks. */
const ROOMY_SEATS = 6;

function quietText(table: LobbyTableView): string {
  if (!isOpen(table)) return table.status === "halted" ? "Table halted" : "Table stopped";
  return table.seats.length < 2 ? "Waiting for players" : "Between hands";
}

/** The selected table on a small felt: who sits where, with what, and the pot. */
export function TablePreview({ table, username }: { table: LobbyTableView; username: string | null }) {
  const fee = feeText(table);
  return (
    <section className={`${styles.panel} ${styles.preview}`} aria-label={`Preview of ${table.name}`}>
      <div className={styles.previewHead}>
        <h2 className={styles.h3}>{table.name}</h2>
        <span className={styles.sub}>
          {table.maxSeats} seats · {shortAmount(table.smallBlind)} / {shortAmount(table.bigBlind)} {unitName()}
        </span>
      </div>
      <div className={styles.room} data-dense={table.maxSeats > ROOMY_SEATS}>
        <div className={styles.felt} aria-hidden="true" />
        <p className={styles.pot} data-testid="lobby-pot">
          {table.handInPlay && table.pot !== null ? (
            <>
              <span className={styles.label}>Pot</span>
              <span className={styles.potValue} title={exactLabel(table.pot)}>
                {feltAmount(table.pot)}
              </span>
            </>
          ) : (
            <span className={styles.quiet}>{quietText(table)}</span>
          )}
        </p>
        <ul className={styles.seats} aria-label={`Seats at ${table.name}`}>
          {Array.from({ length: table.maxSeats }, (_, seat) => {
            const player = table.seats.find((s) => s.seat === seat);
            const held = table.held?.find((h) => h.seat === seat);
            const { left, top } = seatSpot(seat, table.maxSeats);
            return (
              <li key={seat} className={styles.seat} style={{ left: `${left}%`, top: `${top}%` }} data-mine={player !== undefined && player.username === username}>
                {player ? (
                  <>
                    <span className={styles.face}>
                      <Portrait name={player.username} code={player.portrait} />
                      <span className={styles.flag}>
                        <CountryFlag code={player.country} />
                      </span>
                    </span>
                    <span className={styles.seatName} title={player.username}>
                      {player.username}
                    </span>
                    {player.bot ? <BotTag /> : null}
                    <span className={styles.stack} title={exactLabel(player.stack)}>
                      {feltAmount(player.stack)}
                    </span>
                  </>
                ) : held?.username ? (
                  <>
                    <span className={styles.face}>
                      <Portrait name={held.username} />
                    </span>
                    <span className={styles.seatName} title={held.username}>
                      {held.username}
                    </span>
                    <span className={styles.stack}>{username !== null && held.username === username ? "Held for you" : feltAmount("0")}</span>
                  </>
                ) : (
                  <>
                    <span className={`${styles.face} ${styles.free}`} />
                    <span className={styles.freeText}>{held === undefined ? "Open seat" : "Seat held"}</span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {fee ? <p className={styles.sub}>{fee}</p> : null}
      <Link href={`/table/${table.id}`} className={`${styles.btn} ${styles.primary}`}>
        Open table
      </Link>
    </section>
  );
}
