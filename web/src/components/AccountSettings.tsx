"use client";

import { isCountryCode, listCountries, type MyAccount, type MyProfile } from "@telcoinpoker/shared";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { apiRequest } from "../lib/api";
import { CountryFlag } from "./CountryFlag";

export function AccountSettings({ profile }: { profile: MyProfile }) {
  const router = useRouter();
  const countries = useMemo(() => listCountries(), []);
  const [country, setCountry] = useState<string>(profile.country);
  const [showOnLeaderboards, setShowOnLeaderboards] = useState(profile.showOnLeaderboards);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function patch(body: { country?: string; showOnLeaderboards?: boolean }, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await apiRequest<MyAccount>("/api/me/profile", { method: "PATCH", body });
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
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
      setBusy(false);
    }
  }

  return (
    <div>
      <div className="field">
        <label htmlFor="account-country">Country</label>
        <div className="row">
          <CountryFlag code={country} />
          <select
            id="account-country"
            className="select"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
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
        <span className="muted">Shown next to your name. It is not used for any eligibility check.</span>
      </div>

      <label className="checkbox">
        <input
          type="checkbox"
          checked={showOnLeaderboards}
          disabled={busy}
          onChange={(event) => onToggle(event.target.checked)}
          data-testid="show-on-leaderboards"
        />
        Show me on leaderboards
      </label>
      <p className="muted" data-testid="leaderboard-toggle-note">
        Turning this off hides you from leaderboards only. Your public profile page stays visible to anyone with your username.
      </p>

      <div aria-live="polite">
        {message ? <p className="status-ok" data-testid="account-message">{message}</p> : null}
        {error ? <p className="error" role="alert" data-testid="account-error">{error}</p> : null}
      </div>

      <div className="row" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={onSignOut} disabled={busy} data-testid="sign-out">
          Sign out
        </button>
      </div>
    </div>
  );
}
