import type { PlayerStats } from "@telcoinpoker/shared";
import { formatCount, formatDecimal, formatNet, formatPercent, netSign } from "../lib/format";
import styles from "./StatsGrid.module.css";

interface StatDef {
  key: keyof PlayerStats;
  label: string;
  definition: string;
}

const STAT_DEFS: readonly StatDef[] = [
  { key: "hands", label: "Hands", definition: "Hands played in this period." },
  { key: "netWei", label: "Net won", definition: "Total TEL won or lost in this period, after rake." },
  { key: "bb100", label: "BB/100", definition: "BB/100: big blinds won per 100 hands. Higher is better." },
  { key: "vpip", label: "VPIP", definition: "VPIP: share of hands where the player put money in preflop by choice (blinds don't count)." },
  { key: "pfr", label: "PFR", definition: "PFR: share of hands where the player raised preflop." },
  { key: "threeBet", label: "3-bet", definition: "3-bet: share of chances where the player re-raised a preflop raise." },
  { key: "cbet", label: "C-bet", definition: "C-bet: share of chances where the preflop raiser bet on the flop." },
  { key: "af", label: "AF", definition: "AF: aggression factor, (bets + raises) divided by calls after the flop. Higher means more aggressive." },
  { key: "wtsd", label: "WTSD", definition: "WTSD: share of hands that saw the flop and went on to showdown." },
  { key: "wsd", label: "W$SD", definition: "W$SD: share of showdowns the player won." },
  { key: "wwsf", label: "WWSF", definition: "WWSF: share of hands that saw the flop and were won by the player." },
];

export function formatStat(key: keyof PlayerStats, stats: PlayerStats): string {
  switch (key) {
    case "hands":
      return formatCount(stats.hands);
    case "netWei":
      return formatNet(stats.netWei);
    case "bb100":
      return formatDecimal(stats.bb100);
    case "af":
      return formatDecimal(stats.af);
    default:
      return formatPercent(stats[key]);
  }
}

export function StatsGrid({ stats }: { stats: PlayerStats }) {
  return (
    <dl className={styles.grid} data-testid="stats-grid">
      {STAT_DEFS.map((def) => {
        const descId = `stat-desc-${def.key}`;
        const tone = def.key === "netWei" ? netSign(stats.netWei) : "zero";
        const toneClass = tone === "positive" ? styles.positive : tone === "negative" ? styles.negative : "";
        return (
          <div key={def.key} className={styles.stat} tabIndex={0} title={def.definition} aria-describedby={descId}>
            <dt className={styles.label}>
              {def.label}
              <span id={descId} hidden>
                {def.definition}
              </span>
            </dt>
            <dd className={`${styles.value} ${toneClass}`} data-testid={`stat-${def.key}`}>
              {formatStat(def.key, stats)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
