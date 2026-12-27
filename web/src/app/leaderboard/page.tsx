import { MIN_HANDS_FOR_WINRATE, type LeaderboardEntry, type LeaderboardMetric } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import Link from "next/link";
import styles from "../../components/leaderboard/Leaderboard.module.css";
import { LeaderboardTable } from "../../components/leaderboard/LeaderboardTable";
import { MINIMUM_LINE, SidePanels } from "../../components/leaderboard/SidePanels";
import { SampleDataBanner } from "../../components/SampleDataBanner";
import { PERIOD_LABELS, PeriodTabs, Tabs } from "../../components/Tabs";
import { loadDisplayUnit } from "../../lib/network";
import { parseMetric, parsePeriod } from "../../lib/params";
import { unitName } from "../../lib/unit";
import { getMe, serverApi } from "../../lib/server-api";
import { PAGE_DESCRIPTIONS } from "../../lib/site";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Leaderboard", description: PAGE_DESCRIPTIONS.leaderboard };

const metricLabels = (): Record<LeaderboardMetric, string> => ({ net: `Winnings in ${unitName()}`, bb100: "Big blinds per 100 hands", hands: "Hands played" });
const METRICS: LeaderboardMetric[] = ["net", "bb100", "hands"];
const SHOWN_PLAYERS = 50;

export default async function LeaderboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const metric = parseMetric(query.metric);
  const period = parsePeriod(query.period);
  const [result, me] = await Promise.all([
    serverApi<LeaderboardEntry[]>(`/leaderboard?metric=${metric}&period=${period}&limit=${SHOWN_PLAYERS}`),
    getMe(),
    loadDisplayUnit(),
  ]);
  const labels = metricLabels();
  const entries = result.data;
  const href = (m: LeaderboardMetric, p: string) => `/leaderboard?metric=${m}&period=${p}`;
  return (
    <div className="stack">
      <SampleDataBanner show={result.meta?.sampleData} />
      <div>
        <h1>Leaderboard</h1>
        {/* With no entries, the empty panel states the minimum itself. */}
        {metric === "bb100" && entries.length > 0 ? <p className={styles.sub}>{MINIMUM_LINE}</p> : null}
      </div>
      <div className={styles.controls}>
        <div className={styles.control}>
          <span className={styles.label} aria-hidden="true">Period</span>
          <PeriodTabs current={period} hrefFor={(p) => href(metric, p)} />
        </div>
        <div className={styles.control}>
          <span className={styles.label} aria-hidden="true">Rank by</span>
          <Tabs label="Rank by" items={METRICS.map((m) => ({ label: labels[m], href: href(m, period), active: m === metric }))} />
        </div>
      </div>
      <div className={styles.layout}>
        {entries.length === 0 ? (
          <section className={styles.empty} data-testid="leaderboard-empty">
            <h2>No ranked players yet</h2>
            <p>
              {metric === "bb100"
                ? `Nobody has played ${MIN_HANDS_FOR_WINRATE} hands with another player in this period (${PERIOD_LABELS[period].toLowerCase()}), so there is no BB/100 ranking.`
                : period === "all"
                  ? "No player to rank since the reset yet."
                  : `No player has a settled hand to rank in this period (${PERIOD_LABELS[period].toLowerCase()}).`}
            </p>
            <Link href="/#tables" className="btn btn-secondary">
              Back to the lobby
            </Link>
          </section>
        ) : (
          <LeaderboardTable
            entries={entries}
            metric={metric}
            caption={`${labels[metric]}, ${PERIOD_LABELS[period]}`}
            total={result.meta?.total ?? entries.length}
            you={result.meta?.you ?? null}
          />
        )}
        <SidePanels profile={me?.profile ?? null} explainMinimum={metric !== "bb100"} since={result.meta?.since} />
      </div>
    </div>
  );
}
