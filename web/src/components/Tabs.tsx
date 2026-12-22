import { STATS_PERIODS, type StatsPeriod } from "@telcoinpoker/shared";
import Link from "next/link";
import styles from "./Tabs.module.css";

export interface TabItem {
  label: string;
  href: string;
  active: boolean;
}

export function Tabs({ label, items }: { label: string; items: TabItem[] }) {
  return (
    <nav aria-label={label} className={styles.tabs}>
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className={`${styles.tab} ${item.active ? styles.active : ""}`}
          aria-current={item.active ? "page" : undefined}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

export const PERIOD_LABELS: Record<StatsPeriod, string> = { "7d": "7 days", "30d": "30 days", all: "All time" };

export function PeriodTabs({ current, hrefFor }: { current: StatsPeriod; hrefFor: (period: StatsPeriod) => string }) {
  return (
    <Tabs
      label="Time period"
      items={STATS_PERIODS.map((period) => ({ label: PERIOD_LABELS[period], href: hrefFor(period), active: period === current }))}
    />
  );
}
