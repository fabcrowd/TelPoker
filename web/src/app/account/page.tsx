import type { PlayerProfileView } from "@telcoinpoker/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountTabs } from "../../components/account/AccountTabs";
import { PlayerIdentity } from "../../components/account/PlayerIdentity";
import { StatsSection } from "../../components/account/StatsSection";
import { AccountSettings } from "../../components/AccountSettings";
import { SampleDataBanner } from "../../components/SampleDataBanner";
import { ApiError } from "../../lib/api";
import { loadDisplayUnit } from "../../lib/network";
import { parsePeriod } from "../../lib/params";
import { getMeOrThrow, serverApi } from "../../lib/server-api";
import styles from "./Account.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await getMeOrThrow();
  if (!me) redirect("/login");
  if (!me.profile) redirect("/welcome");
  const { profile } = me;
  const period = parsePeriod((await searchParams).period);
  // An excluded player has no public profile (404), and must still reach their own settings.
  const stats = await serverApi<PlayerProfileView>(`/players/${encodeURIComponent(profile.username)}?period=${period}`).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "NOT_FOUND") return null;
    throw error;
  });
  await loadDisplayUnit();
  const publicPath = `/players/${encodeURIComponent(profile.username)}`;
  return (
    <div className="stack">
      <AccountTabs current="/account" />
      <PlayerIdentity player={profile} headingTestId="account-heading">
        <div className={styles.wallet}>
          <p className={styles.address}>
            <span className={styles.addressLabel}>Wallet</span>
            <span className="address" data-testid="account-address">{me.address}</span>
          </p>
          {stats ? (
            <Link href={publicPath} className="btn btn-secondary">
              View your public profile
            </Link>
          ) : null}
        </div>
      </PlayerIdentity>
      <section className="card" aria-labelledby="settings-title">
        <h2 id="settings-title" className={styles.settingsTitle}>
          Settings
        </h2>
        <AccountSettings profile={profile} />
      </section>
      <SampleDataBanner show={stats?.meta?.sampleData} />
      {stats ? (
        <StatsSection title="Your stats" period={period} hrefFor={(p) => `/account?period=${p}`} stats={stats.data.stats} />
      ) : (
        <p className="muted">No statistics are shown for this account.</p>
      )}
    </div>
  );
}
