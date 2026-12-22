import { redirect } from "next/navigation";
import { LoginButton } from "../../components/LoginButton";
import { getMe } from "../../lib/server-api";

export default async function LoginPage() {
  const me = await getMe();
  if (me) redirect(me.profile ? "/account" : "/welcome");
  return (
    <div className="card card-narrow">
      <h1>Sign in</h1>
      <p className="muted">One signature. No gas and no transaction.</p>
      <LoginButton />
    </div>
  );
}
