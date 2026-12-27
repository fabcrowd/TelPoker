"use client";

import { isCountryCode, listCountries, type MyAccount, type MyProfile } from "@telcoinpoker/shared";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { apiRequest } from "../lib/api";
import { DisconnectWalletButton } from "./DisconnectWalletButton";
import { PortraitEditor } from "./account/PortraitEditor";
import styles from "./AccountSettings.module.css";
import { CountryFlag } from "./CountryFlag";

export function AccountSettings({ profile }: { profile: MyProfile }) {
  const router = useRouter();
  const countries = useMemo(() => listCountries(), []);
  const [country, setCountry] = useState<string>(profile.country);
  const [showOnLeaderboards, setShowOnLeaderboards] = useState(profile.showOnLeaderboards);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The portrait row is tall, so its result is shown beside its own buttons and not below the other rows.
  const [atPortrait, setAtPortrait] = useState(false);

  async function patch(body: { country?: string; showOnLeaderboards?: boolean; portrait?: string | null }, done: string): Promise<boolean> {
    setBusy(true);
    setAtPortrait(body.portrait !== undefined);
    setError(null);
    setMessage(null);
    try {
      const saved = await apiRequest<MyAccount>("/api/me/profile", { method: "PATCH", body });
      // An API server older than portraits drops the key and still answers 200.
      if (body.portrait !== undefined && saved.data.profile?.portrait !== body.portrait) {
        throw new Error("Your portrait could not be saved. Try again later.");
      }
      setMessage(done);
      router.refresh();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your change.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onToggle(next: boolean) {
    const previous = showOnLeaderboards;
    setShowOnLeaderboards(next);
    if (!(await patch({ showOnLeaderboards: next }, "Leaderboard setting saved."))) setShowOnLeaderboards(previous);
  }

  async function onSignOut() {
    setBusy(true);
    try {
      await apiRequest<Record<string, never>>("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } catch (cause) {
      // The sign-out error belongs to the shared area; an earlier portrait result must not move there with it.
      setAtPortrait(false);
      setMessage(null);
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
      setBusy(false);
    }
  }

  const notice = (
    <>
      {message ? <p className="status-ok" data-testid="account-message">{message}</p> : null}
      {error ? <p className="error" role="alert" data-testid="account-error">{error}</p> : null}
    </>
  );

  return (
    <div>
      {profile.portrait !== undefined ? <PortraitEditor profile={profile} busy={busy} onPatch={patch} notice={atPortrait ? notice : null} onEdit={() => (atPortrait ? setMessage(null) : undefined)} /> : null}

      <div className={styles.row}>
        <div>
          <label htmlFor="account-country" className={styles.name}>
            Country
          </label>
          <p id="account-country-help" className={styles.help}>
            Shown next to your name. It is not used for any eligibility check.
          </p>
        </div>
        <div className={`${styles.control} ${styles.countryControl}`}>
          <CountryFlag code={country} />
          <select
            id="account-country"
            className="select"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            aria-describedby="account-country-help"
            data-testid="account-country-select"
          >
            {countries.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || !isCountryCode(country) || country === profile.country}
            onClick={() => patch({ country }, "Country saved.")}
            data-testid="account-country-save"
          >
            Save country
          </button>
        </div>
      </div>

      <div className={styles.row}>
        <div>
          <p className={styles.name}>Leaderboards</p>
          <p id="account-leaderboard-help" className={styles.help} data-testid="leaderboard-toggle-note">
            Turning this off hides you from leaderboards only. Your public profile page stays visible to anyone with your username.
          </p>
        </div>
        <div className={styles.control}>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={showOnLeaderboards}
              disabled={busy}
              onChange={(event) => onToggle(event.target.checked)}
              aria-describedby="account-leaderboard-help"
              data-testid="show-on-leaderboards"
            />
            Show me on leaderboards
          </label>
        </div>
      </div>

      <div className={styles.message} aria-live="polite">
        {atPortrait ? null : notice}
      </div>

      <div className={styles.row}>
        <div>
          <p className={styles.name}>Session</p>
          <p className={styles.help}>Sign out ends this browser session. Disconnect wallet also asks the wallet to forget this site, so you can sign in with another account.</p>
        </div>
        <div className={`${styles.control} ${styles.sessionControl}`}>
          <button type="button" className={`btn btn-secondary ${styles.signOut}`} onClick={onSignOut} disabled={busy} data-testid="sign-out">
            Sign out
          </button>
          <DisconnectWalletButton className={`btn btn-secondary ${styles.signOut}`} />
        </div>
      </div>
    </div>
  );
}
