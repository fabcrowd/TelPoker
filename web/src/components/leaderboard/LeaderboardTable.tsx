import { MIN_HANDS_FOR_WINRATE, type LeaderboardEntry, type LeaderboardMetric } from "@telcoinpoker/shared";
import Link from "next/link";
import { EMPTY_VALUE, formatCount, formatSignedDecimal, formatWinnings, netSign } from "../../lib/format";
import { CountryFlag } from "../CountryFlag";
import { Portrait } from "../table/Portrait";
import { BotTag } from "../BotTag";
import styles from "./Leaderboard.module.css";
import { unitName } from "../../lib/unit";

const TOP_RANKS = 3;
const columns = (): readonly { metric: LeaderboardMetric; heading: string }[] => [
  { metric: "hands", heading: "Hands" },
  { metric: "net", heading: `Winnings (${unitName()})` },
  { metric: "bb100", heading: "BB/100" },
];

/** BB/100 over a few hands says nothing, so below the ranking minimum it shows a dash (PLAN 3.11). */
function valueText(metric: LeaderboardMetric, entry: LeaderboardEntry): string {
  if (metric === "net") return formatWinnings(entry.netWei);
  if (metric === "bb100") return entry.hands < MIN_HANDS_FOR_WINRATE ? EMPTY_VALUE : formatSignedDecimal(entry.bb100);
  return formatCount(entry.hands);
}

type Columns = ReturnType<typeof columns>;

/** A column of dashes says nothing, so a column none of the rows has a value for is left out. */
const columnsFor = (rows: readonly LeaderboardEntry[]): Columns => columns().filter((c) => rows.some((entry) => valueText(c.metric, entry) !== EMPTY_VALUE));

/** The values that are not ranked, for a screen reader on a phone, where their columns are hidden. Not drawn anywhere. */
function otherValues(shown: Columns, ranked: LeaderboardMetric, entry: LeaderboardEntry): string {
  const parts: Record<LeaderboardMetric, string> = {
    hands: `${valueText("hands", entry)} ${entry.hands === 1 ? "hand" : "hands"}`,
    net: `${valueText("net", entry)} ${unitName()}`,
    bb100: `BB/100 ${valueText("bb100", entry)}`,
  };
  return shown.filter((c) => c.metric !== ranked).map((c) => parts[c.metric]).join(" · ");
}

interface RowProps {
  shown: Columns;
  entry: LeaderboardEntry;
  metric: LeaderboardMetric;
  isYou: boolean;
  pinned?: boolean;
}

function PlayerRow({ shown, entry, metric, isYou, pinned = false }: RowProps) {
  return (
    <tr
      className={`${styles.row} ${pinned ? styles.pinned : ""}`}
      data-testid={pinned ? "leaderboard-you" : "leaderboard-row"}
      data-top={entry.rank <= TOP_RANKS ? "" : undefined}
      data-you={isYou ? "" : undefined}
    >
      <td className={styles.rank}>
        <span className={styles.rankMark}>{formatCount(entry.rank)}</span>
      </td>
      <th scope="row" className={styles.playerCell}>
        <div className={styles.player}>
          <span className={styles.portrait}>
            <Portrait name={entry.username} code={entry.portrait} />
          </span>
          <span className={styles.flag}>
            <CountryFlag code={entry.country} />
          </span>
          <span className={styles.name}>
            <Link href={`/players/${encodeURIComponent(entry.username)}`} title={entry.username}>{pinned ? `You, rank ${formatCount(entry.rank)}` : entry.username}</Link>
            {entry.bot ? <BotTag /> : null}
            {isYou && !pinned ? <span className={styles.youTag}>You</span> : null}
          </span>
          <span className={styles.others}>{otherValues(shown, metric, entry)}</span>
        </div>
      </th>
      {shown.map((column) => {
        const ranked = column.metric === metric;
        return (
          <td
            key={column.metric}
            className={styles.value}
            data-column={column.metric}
            data-ranked={ranked ? "" : undefined}
            data-testid={ranked ? "leaderboard-value" : undefined}
            data-sign={column.metric === "net" ? netSign(entry.netWei) : undefined}
          >
            {valueText(column.metric, entry)}
          </td>
        );
      })}
    </tr>
  );
}

export interface LeaderboardTableProps {
  entries: LeaderboardEntry[];
  metric: LeaderboardMetric;
  caption: string;
  /** How many players are ranked in all, shown or not. */
  total: number;
  /** The signed-in player's own entry, or null. */
  you: LeaderboardEntry | null;
}

export function LeaderboardTable({ entries, metric, caption, total, you }: LeaderboardTableProps) {
  const youAreListed = you !== null && entries.some((entry) => entry.username === you.username);
  const pinned = you !== null && !youAreListed ? you : null;
  const more = total - entries.length - (pinned ? 1 : 0);
  const shown = columnsFor(pinned ? [...entries, pinned] : entries);
  return (
    <div className={styles.panel}>
      <table className={styles.table} data-testid="leaderboard-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={styles.rank}>Rank</th>
            <th scope="col">Player</th>
            {shown.map((column) => {
              const ranked = column.metric === metric;
              return (
                <th
                  key={column.metric}
                  scope="col"
                  className={styles.value}
                  data-column={column.metric}
                  data-ranked={ranked ? "" : undefined}
                  aria-sort={ranked ? "descending" : undefined}
                >
                  {column.heading}
                  {ranked ? (
                    <svg className={styles.sortMark} viewBox="0 0 8 6" aria-hidden="true" focusable="false">
                      <path d="M0 0h8L4 6z" fill="currentColor" />
                    </svg>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <PlayerRow key={entry.username} shown={shown} entry={entry} metric={metric} isYou={entry.username === you?.username} />
          ))}
        </tbody>
        {more > 0 || pinned ? (
          <tbody>
            {more > 0 ? (
              // Three cells, not one wide one: the phone shows three columns, and a wider span would add empty ones to its fixed layout.
              <tr>
                <td className={styles.more} />
                <td colSpan={2} className={styles.more}>
                  {`${formatCount(more)} more ${more === 1 ? "player" : "players"}`}
                </td>
                <td colSpan={shown.length - 1} className={`${styles.more} ${styles.moreRest}`} />
              </tr>
            ) : null}
            {pinned ? <PlayerRow shown={shown} entry={pinned} metric={metric} isYou pinned /> : null}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}
