import type { PlayerStats, StatsPeriod } from "@telcoinpoker/shared";
import { StatsGrid } from "../StatsGrid";
import { PeriodTabs } from "../Tabs";
import styles from "./StatsSection.module.css";

export interface StatsSectionProps {
  title: string;
  period: StatsPeriod;
  hrefFor: (period: StatsPeriod) => string;
  stats: PlayerStats;
}

export function StatsSection({ title, period, hrefFor, stats }: StatsSectionProps) {
  return (
    <section className={styles.section} aria-labelledby="stats-title">
      <div className={styles.head}>
        <h2 id="stats-title">{title}</h2>
        <PeriodTabs current={period} hrefFor={hrefFor} />
      </div>
      <StatsGrid stats={stats} />
    </section>
  );
}
