import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DisconnectWalletButton } from "../../components/DisconnectWalletButton";
import { WelcomeForm } from "../../components/WelcomeForm";
import { safeNextPath } from "../../lib/safeNext";
import { getMeOrThrow } from "../../lib/server-api";
import styles from "./Welcome.module.css";

export const metadata: Metadata = { title: "Pick a username" };

export default async function WelcomePage(props: { searchParams?: Promise<{ next?: string | string[] }> } = {}) {
  const [me, query] = await Promise.all([getMeOrThrow(), props.searchParams]);
  // ?next= is the page that sent the player here: both ways out keep it.
  const next = safeNextPath(typeof query?.next === "string" ? query.next : null, "");
  if (!me) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  if (me.profile) redirect(next || "/");
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Welcome</h1>
      <p className={styles.lead}>Pick a username and a country to finish setting up your account.</p>
      <p className={styles.wallet}>
        Signed in with <span className="address" data-testid="welcome-address">{me.address}</span>.
        If this is not the wallet you meant to use, disconnect it and sign in with the other one.
      </p>
      <div className={styles.disconnect}>
        <DisconnectWalletButton />
      </div>
      <WelcomeForm />
    </div>
  );
}
