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
import { FeltPanel } from "./account/FeltPanel";
import { PlayerName } from "./PlayerName";
import styles from "./WelcomeForm.module.css";

const DEBOUNCE_MS = 400;

type Availability = { name: string; status: "checking" | "available" | "taken" | "invalid" | "error" };

/** Where to go once the profile exists: the page that sent the player here (?next=, a same-origin path), else the lobby, whose steps lead to chips and a seat. */
function afterWelcome(): string {
  const next = safeNextPath(new URLSearchParams(window.location.search).get("next"), "/");
  return next === "/" ? "/#tables" : next;
}

/** A verdict on the username. The mark differs in shape, so the answer does not rest on colour. */
function Verdict({ ok, children }: { ok: boolean; children: string }) {
  return (
    <span className={ok ? "status-ok" : "status-bad"}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={ok ? "M5 12.5l4.5 4.5L19 7.5" : "M6 6l12 12M18 6L6 18"} />
      </svg>
      {children}
    </span>
  );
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
  const nameState = validation?.ok === false || current === "taken" || current === "invalid" ? "bad" : current === "available" ? "ok" : undefined;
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
    <>
      <div className={styles.preview} aria-hidden="true">
        <FeltPanel>
          <p className={styles.previewLabel}>How other players see you</p>
          <div className={styles.previewName}>
            {username.trim() === "" && country === "" ? (
              <span className={styles.previewEmpty}>Your username</span>
            ) : (
              <PlayerName username={username.trim() || "Your username"} country={country} />
            )}
          </div>
        </FeltPanel>
      </div>

      <form onSubmit={onSubmit} noValidate className={`card ${styles.form}`}>
        <div className={`field ${styles.field}`}>
          <label htmlFor="username">Username</label>
          <p id="username-help" className={styles.help}>
            {USERNAME_RULES_TEXT}
          </p>
          <p id="username-permanent" className={styles.permanent}>
            You can&apos;t change your username later.
          </p>
          <input
            id="username"
            className={`input ${styles.control}`}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={32}
            aria-describedby="username-help username-permanent username-status"
            aria-invalid={nameState === "bad"}
            data-state={nameState}
            data-testid="username-input"
          />
          <span id="username-status" className={styles.status} aria-live="polite" data-testid="username-availability">
            {validation && !validation.ok ? (
              <Verdict ok={false}>{usernameReasonText(validation.reason)}</Verdict>
            ) : current === "checking" ? (
              <span className="muted">Checking…</span>
            ) : current === "available" ? (
              <Verdict ok>Available</Verdict>
            ) : current === "taken" ? (
              <Verdict ok={false}>Taken</Verdict>
            ) : current === "invalid" ? (
              <Verdict ok={false}>That username can&apos;t be used.</Verdict>
            ) : current === "error" ? (
              <span className="muted">Could not check availability. You can still try to save.</span>
            ) : null}
          </span>
        </div>

        <div className={`field ${styles.field}`}>
          <label htmlFor="country">Country</label>
          <p id="country-help" className={styles.help}>
            Shown next to your name. It is not used for any eligibility check.
          </p>
          <select
            id="country"
            className={`select ${styles.control}`}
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

        <button type="submit" className={`btn ${styles.submit}`} disabled={!canSubmit} data-testid="welcome-submit">
          {submitting ? "Saving…" : "Save and continue"}
        </button>
        {formError ? (
          <p className="error" role="alert" data-testid="welcome-error">
            {formError}
          </p>
        ) : null}
      </form>
    </>
  );
}
