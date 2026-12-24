import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { WelcomeForm } from "../../components/WelcomeForm";
import { getMeOrThrow } from "../../lib/server-api";
import styles from "./Welcome.module.css";

export const metadata: Metadata = { title: "Pick a username" };

export default async function WelcomePage() {
  const me = await getMeOrThrow();
  if (!me) redirect("/login");
  if (me.profile) redirect("/");
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Welcome</h1>
      <p className={styles.lead}>Pick a username and a country to finish setting up your account.</p>
      <WelcomeForm />
    </div>
  );
}
