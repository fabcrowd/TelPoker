import type { PlayerProfileView } from "@telcoinpoker/shared";
import { countryName } from "@telcoinpoker/shared";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountSettings } from "../../components/AccountSettings";
import { PlayerName } from "../../components/PlayerName";
import { SampleDataBanner } from "../../components/SampleDataBanner";
import { StatsGrid } from "../../components/StatsGrid";
import { PeriodTabs } from "../../components/Tabs";
import { formatDate } from "../../lib/format";
import { loadDisplayUnit } from "../../lib/network";
import { parsePeriod } from "../../lib/params";
import { getMe, serverApi } from "../../lib/server-api";

export const dynamic = "force-dynamic";

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMe();
  if (!me) redirect("/login");
  if (!me.profile) redirect("/welcome");
  const { profile } = me;
  const period = parsePeriod((await searchParams).period);
  const stats = await serverApi<PlayerProfileView>(`/players/${encodeURIComponent(profile.username)}?period=${period}`);
  await loadDisplayUnit();
  const publicPath = `/players/${encodeURIComponent(profile.username)}`;
  return (
    <div className="stack">
      <SampleDataBanner show={stats.meta?.sampleData} />
      <div className="card">
        <h1 data-testid="account-heading">
          <PlayerName username={profile.username} country={profile.country} bot={profile.bot} />
        </h1>
        <p className="muted">
          {countryName(profile.country)} · Member since {formatDate(profile.memberSince)}
        </p>
        <p>
          Wallet: <span className="address" data-testid="account-address">{me.address}</span>
        </p>
        <p>
          <Link href={publicPath}>View your public profile</Link>
        </p>
      </div>
      <div className="card">
        <h2>Settings</h2>
        <AccountSettings profile={profile} />
      </div>
      <h2>Your stats</h2>
      <PeriodTabs current={period} hrefFor={(p) => `/account?period=${p}`} />
      <StatsGrid stats={stats.data.stats} />
    </div>
  );
}
