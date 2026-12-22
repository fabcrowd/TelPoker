"use client";

import {
  isCountryCode,
  listCountries,
  USERNAME_RULES_TEXT,
  usernameReasonText,
  validateUsername,
  type MyAccount,
  type UsernameAvailability,
} from "@telcoinpoker/shared";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError, apiRequest } from "../lib/api";
import { safeNextPath } from "../lib/safeNext";
import { CountryFlag } from "./CountryFlag";

const DEBOUNCE_MS = 400;

type Availability = { name: string; status: "checking" | "available" | "taken" | "invalid" | "error" };

/** Where to go once the profile exists: the page that sent the player here (?next=, a same-origin path), else the account page. */
function afterWelcome(): string {
  return safeNextPath(new URLSearchParams(window.location.search).get("next"), "/account");
}

export function WelcomeForm() {
  const router = useRouter();
  const countries = useMemo(() => listCountries(), []);
  const [username, setUsername] = useState("");
  const [country, setCountry] = useState("");
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const validation = username.trim() === "" ? null : validateUsername(username);
  const validName = validation?.ok ? validation.username : null;

  useEffect(() => {
    if (!validName) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setAvailability({ name: validName, status: "checking" });
      try {
        const { data } = await apiRequest<UsernameAvailability>(`/api/usernames/${encodeURIComponent(validName)}`);
        if (cancelled) return;
        setAvailability({ name: validName, status: data.available ? "available" : data.reason === "taken" ? "taken" : "invalid" });
      } catch {
        if (!cancelled) setAvailability({ name: validName, status: "error" });
      }
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [validName]);

  const current = validName && availability?.name === validName ? availability.status : null;
  const canSubmit = validName !== null && isCountryCode(country) && current !== "taken" && current !== "invalid" && !submitting;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!validName || !canSubmit) return;
    setSubmitting(true);
    setFormError(null);
    try {
      await apiRequest<MyAccount>("/api/me/profile", { method: "POST", body: { username: validName, country } });
      router.replace(afterWelcome());
      router.refresh();
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === "USERNAME_TAKEN") {
        setAvailability({ name: validName, status: "taken" });
      } else if (cause instanceof ApiError && cause.code === "PROFILE_EXISTS") {
        router.replace(afterWelcome());
        router.refresh();
        return;
      } else {
        setFormError(cause instanceof Error ? cause.message : "Could not save your profile.");
      }
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate>
      <div className="field">
        <label htmlFor="username">Username</label>
        <input
          id="username"
          className="input"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={32}
          aria-describedby="username-help username-status"
          data-testid="username-input"
        />
        <span id="username-help" className="muted">
          {USERNAME_RULES_TEXT} You can&apos;t change your username later.
        </span>
        <span id="username-status" aria-live="polite" data-testid="username-availability">
          {validation && !validation.ok ? (
            <span className="status-bad">{usernameReasonText(validation.reason)}</span>
          ) : current === "checking" ? (
            <span className="muted">Checking…</span>
          ) : current === "available" ? (
            <span className="status-ok">Available</span>
          ) : current === "taken" ? (
            <span className="status-bad">Taken</span>
          ) : current === "invalid" ? (
            <span className="status-bad">That username can&apos;t be used.</span>
          ) : current === "error" ? (
            <span className="muted">Could not check availability. You can still try to save.</span>
          ) : null}
        </span>
      </div>

      <div className="field">
        <label htmlFor="country">Country</label>
        <div className="row">
          <CountryFlag code={country} />
          <select
            id="country"
            className="select"
            value={country}
            onChange={(event) => setCountry(event.target.value)}
            aria-describedby="country-help"
            data-testid="country-select"
          >
            <option value="">Select a country</option>
            {countries.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.name}
              </option>
            ))}
          </select>
        </div>
        <span id="country-help" className="muted">
          Shown next to your name. It is not used for any eligibility check.
        </span>
      </div>

      <button type="submit" className="btn" disabled={!canSubmit} data-testid="welcome-submit">
        {submitting ? "Saving…" : "Save and continue"}
      </button>
      {formError ? (
        <p className="error" role="alert" data-testid="welcome-error">
          {formError}
        </p>
      ) : null}
    </form>
  );
}
