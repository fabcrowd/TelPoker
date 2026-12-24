import type { PlayerProfileView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PlayerIdentity } from "../../components/account/PlayerIdentity";
import { StatsSection } from "../../components/account/StatsSection";
import { AccountSettings } from "../../components/AccountSettings";
import { SampleDataBanner } from "../../components/SampleDataBanner";
import { loadDisplayUnit } from "../../lib/network";
import { parsePeriod } from "../../lib/params";
import { getMe, serverApi } from "../../lib/server-api";
import styles from "./Account.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your account" };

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
      <PlayerIdentity player={profile} headingTestId="account-heading">
        <div className={styles.wallet}>
          <p className={styles.address}>
            <span className={styles.addressLabel}>Wallet</span>
            <span className="address" data-testid="account-address">{me.address}</span>
          </p>
          <Link href={publicPath} className="btn btn-secondary">
            View your public profile
          </Link>
        </div>
      </PlayerIdentity>
      <section className="card" aria-labelledby="settings-title">
        <h2 id="settings-title" className={styles.settingsTitle}>
          Settings
        </h2>
        <AccountSettings profile={profile} />
      </section>
      <SampleDataBanner show={stats.meta?.sampleData} />
      <StatsSection title="Your stats" period={period} hrefFor={(p) => `/account?period=${p}`} stats={stats.data.stats} />
    </div>
  );
}
