import type { PlayerStats } from "@telcoinpoker/shared";
import { formatCount, formatDecimal, formatNet, formatPercent, formatSignedDecimal, netSign } from "../lib/format";
import styles from "./StatsGrid.module.css";

interface StatDef {
  key: keyof PlayerStats;
  label: string;
  definition: string;
}

/** The result first: what a reader looks for before how the player plays. */
const HEADLINE: readonly StatDef[] = [
  { key: "netWei", label: "Net won", definition: "Total won or lost in this period, after rake." },
  { key: "bb100", label: "BB/100", definition: "Big blinds won per 100 hands. Higher is better." },
  { key: "hands", label: "Hands", definition: "Hands played in this period." },
];

const GROUPS: readonly { title: string; stats: readonly StatDef[] }[] = [
  {
    title: "Before the flop",
    stats: [
      { key: "vpip", label: "VPIP", definition: "Share of hands where the player put money in preflop by choice (blinds don't count)." },
      { key: "pfr", label: "PFR", definition: "Share of hands where the player raised preflop." },
      { key: "threeBet", label: "3-bet", definition: "Share of chances where the player re-raised a preflop raise." },
    ],
  },
  {
    title: "After the flop",
    stats: [
      { key: "cbet", label: "C-bet", definition: "Share of chances where the preflop raiser bet on the flop." },
      { key: "af", label: "AF", definition: "Aggression factor: (bets + raises) divided by calls after the flop. Higher means more aggressive." },
      { key: "wwsf", label: "WWSF", definition: "Share of hands that saw the flop and were won by the player." },
    ],
  },
  {
    title: "Showdown",
    stats: [
      { key: "wtsd", label: "WTSD", definition: "Share of hands that saw the flop and went on to showdown." },
      { key: "wsd", label: "W$SD", definition: "Share of showdowns the player won." },
    ],
  },
];

export function formatStat(key: keyof PlayerStats, stats: PlayerStats): string {
  switch (key) {
    case "hands":
      return formatCount(stats.hands);
    case "netWei":
      return formatNet(stats.netWei);
    case "bb100":
      return formatSignedDecimal(stats.bb100);
    case "af":
      return formatDecimal(stats.af);
    default:
      return formatPercent(stats[key]);
  }
}

function Stat({ def, stats, className, valueClass = "" }: { def: StatDef; stats: PlayerStats; className: string | undefined; valueClass?: string | undefined }) {
  return (
    <div className={className}>
      <dt className={styles.label}>{def.label}</dt>
      <dd className={`${styles.value} ${valueClass}`} data-testid={`stat-${def.key}`}>
        {formatStat(def.key, stats)}
      </dd>
      <dd className={styles.definition}>{def.definition}</dd>
    </div>
  );
}

export function StatsGrid({ stats }: { stats: PlayerStats }) {
  const tone = netSign(stats.netWei);
  const netClass = tone === "positive" ? styles.positive : tone === "negative" ? styles.negative : "";
  return (
    <div className={styles.stats} data-testid="stats-grid">
      {stats.hands === 0 ? (
        <p className={styles.empty} data-testid="stats-empty">
          No hands in this period. A dash means there is nothing to count yet.
        </p>
      ) : null}
      <dl className={styles.headline}>
        {HEADLINE.map((def) => (
          <Stat key={def.key} def={def} stats={stats} className={styles.stat} valueClass={def.key === "netWei" ? netClass : ""} />
        ))}
      </dl>
      <div className={styles.groups}>
        {GROUPS.map((group) => (
          <section key={group.title} className={styles.group}>
            <h3 className={styles.groupTitle}>{group.title}</h3>
            <dl className={styles.rows}>
              {group.stats.map((def) => (
                <Stat key={def.key} def={def} stats={stats} className={styles.row} />
              ))}
            </dl>
          </section>
        ))}
      </div>
    </div>
  );
}
