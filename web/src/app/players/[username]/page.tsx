import type { PlayerProfileView } from "@telcoinpoker/shared";
import { countryName } from "@telcoinpoker/shared";
import { notFound } from "next/navigation";
import { PlayerName } from "../../../components/PlayerName";
import { SampleDataBanner } from "../../../components/SampleDataBanner";
import { StatsGrid } from "../../../components/StatsGrid";
import { PeriodTabs } from "../../../components/Tabs";
import { ApiError } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { loadDisplayUnit } from "../../../lib/network";
import { parsePeriod } from "../../../lib/params";
import { serverApi } from "../../../lib/server-api";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function PlayerPage({ params, searchParams }: Props) {
  const { username } = await params;
  const period = parsePeriod((await searchParams).period);
  let result;
  try {
    result = await serverApi<PlayerProfileView>(`/players/${encodeURIComponent(username)}?period=${period}`);
  } catch (error) {
    if (error instanceof ApiError && error.code === "NOT_FOUND") notFound();
    throw error;
  }
  await loadDisplayUnit();
  const { player, stats } = result.data;
  const base = `/players/${encodeURIComponent(player.username)}`;
  return (
    <div className="stack">
      <SampleDataBanner show={result.meta?.sampleData} />
      <div className="card">
        <h1 data-testid="player-heading">
          <PlayerName username={player.username} country={player.country} bot={player.bot} />
        </h1>
        {player.bot ? <p>A house bot: a program the operator runs.</p> : null}
        <p className="muted">
          {countryName(player.country)} · Member since {formatDate(player.memberSince)}
        </p>
      </div>
      <PeriodTabs current={period} hrefFor={(p) => `${base}?period=${p}`} />
      <StatsGrid stats={stats} />
    </div>
  );
}
