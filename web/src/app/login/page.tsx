import { redirect } from "next/navigation";
import { LoginButton } from "../../components/LoginButton";
import { GetStarted } from "../../components/onboarding/GetStarted";
import { getTableChainId } from "../../lib/network";
import { getMe } from "../../lib/server-api";

export default async function LoginPage() {
  const [me, chainId] = await Promise.all([getMe(), getTableChainId()]);
  if (me) redirect(me.profile ? "/account" : "/welcome");
  return (
    <div className="stack card-narrow">
      <div className="card">
        <h1>Sign in</h1>
        <p className="muted">One signature. No gas and no transaction.</p>
        <LoginButton chainId={chainId} />
      </div>
      <GetStarted chainId={chainId} me={null} tables={[]} pickHref="/" signInHere={false} />
    </div>
  );
}
