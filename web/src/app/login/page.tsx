import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FeltPanel } from "../../components/account/FeltPanel";
import { LoginButton } from "../../components/LoginButton";
import { GetStarted } from "../../components/onboarding/GetStarted";
import { getTableChainId } from "../../lib/network";
import { safeNextPath } from "../../lib/safeNext";
import { getMe } from "../../lib/server-api";
import { PAGE_DESCRIPTIONS } from "../../lib/site";
import styles from "./Login.module.css";

export const metadata: Metadata = { title: "Sign in", description: PAGE_DESCRIPTIONS.login };

export default async function LoginPage(props: { searchParams?: Promise<{ next?: string | string[] }> } = {}) {
  const [me, chainId, query] = await Promise.all([getMe(), getTableChainId(), props.searchParams]);
  // ?next= is the page that sent the player here, as on /welcome.
  const next = typeof query?.next === "string" ? query.next : null;
  if (me) redirect(me.profile ? safeNextPath(next, "/") : next ? `/welcome?next=${encodeURIComponent(next)}` : "/welcome");
  return (
    <div className="stack">
      <FeltPanel>
        <h1 className={styles.title}>Sign in</h1>
        <div className={styles.action}>
          <LoginButton chainId={chainId} />
        </div>
      </FeltPanel>
      <GetStarted chainId={chainId} me={null} tables={[]} pickHref="/" signInHere={false} />
    </div>
  );
}
