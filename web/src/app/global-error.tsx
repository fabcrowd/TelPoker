"use client";

import "@fontsource-variable/archivo/wdth.css";
import { StatusPage } from "../components/status/StatusPage";
import { BrandLockup } from "./BrandMark";
import "./globals.css";

/** Shown when the root layout itself fails, so it brings its own document, type and styles. Its links load the site afresh. */
export default function GlobalErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>TelcoinPoker</title>
        <main className="page">
          <BrandLockup />
          <StatusPage title="Something went wrong" text="We could not load the site. Your TEL is held by the contracts, not by this page." lamp="out">
            <button type="button" className="btn" onClick={reset}>
              Try again
            </button>
            <a href="/" className="btn btn-secondary">
              Go to the lobby
            </a>
            <a href="/leaderboard" className="btn btn-secondary">
              See the leaderboard
            </a>
          </StatusPage>
        </main>
      </body>
    </html>
  );
}
