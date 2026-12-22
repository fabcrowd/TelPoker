import { redirect } from "next/navigation";
import { WelcomeForm } from "../../components/WelcomeForm";
import { getMe } from "../../lib/server-api";

export default async function WelcomePage() {
  const me = await getMe();
  if (!me) redirect("/login");
  if (me.profile) redirect("/account");
  return (
    <div className="card card-narrow">
      <h1>Welcome</h1>
      <p className="muted">Pick a username and a country to finish setting up your account.</p>
      <WelcomeForm />
    </div>
  );
}
