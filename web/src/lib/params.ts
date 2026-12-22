import { LEADERBOARD_METRICS, STATS_PERIODS, type LeaderboardMetric, type StatsPeriod } from "@telcoinpoker/shared";

type Raw = string | string[] | undefined;
const first = (value: Raw): string | undefined => (Array.isArray(value) ? value[0] : value);

export function parsePeriod(value: Raw, fallback: StatsPeriod = "all"): StatsPeriod {
  const v = first(value);
  return STATS_PERIODS.find((p) => p === v) ?? fallback;
}

export function parseMetric(value: Raw, fallback: LeaderboardMetric = "net"): LeaderboardMetric {
  const v = first(value);
  return LEADERBOARD_METRICS.find((m) => m === v) ?? fallback;
}
