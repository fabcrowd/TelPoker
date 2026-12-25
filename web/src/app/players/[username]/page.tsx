import { USERNAME_MAX_LENGTH, type PlayerProfileView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlayerIdentity } from "../../../components/account/PlayerIdentity";
import { StatsSection } from "../../../components/account/StatsSection";
import { SampleDataBanner } from "../../../components/SampleDataBanner";
import { ApiError } from "../../../lib/api";
import { loadDisplayUnit } from "../../../lib/network";
import { playerTitle } from "../../../lib/pageTitles";
import { parsePeriod } from "../../../lib/params";
import { serverApi } from "../../../lib/server-api";
import { playerDescription } from "../../../lib/site";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ username: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const title = playerTitle((await params).username);
  return { title, description: playerDescription(title) };
}

export default async function PlayerPage({ params, searchParams }: Props) {
  const { username } = await params;
  const period = parsePeriod((await searchParams).period);
  // No player has such a name, and the API answers it with an error that reads as an outage.
  if (username.length > USERNAME_MAX_LENGTH) notFound();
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
      <PlayerIdentity player={player} headingTestId="player-heading">
        {player.bot ? <p>A house bot: a program the operator runs.</p> : null}
      </PlayerIdentity>
      <SampleDataBanner show={result.meta?.sampleData} />
      <StatsSection title="Statistics" period={period} hrefFor={(p) => `${base}?period=${p}`} stats={stats} />
    </div>
  );
}
